-- 010_completion_notices.sql
-- When a task is completed (on WhatsApp or in the web app), the task's creator and the assignee's
-- reporting manager get a WhatsApp "task completed" message. Never the person who completed it,
-- and nobody twice. Delivered like every other notification (template outside the 24-hour window
-- when TEMPLATE_MODE=auto; template name task_completed_v1).
--
-- ADDITIVE ONLY: one wider check constraint, one helper and re-created functions. Nothing is
-- dropped or deleted. Safe to run more than once. Run AFTER 009.

-- ================================================================ new notification kinds
do $do$
declare c record;
begin
    for c in select conname from pg_constraint
              where conrelid = 'public.task_notifications'::regclass and contype = 'c'
                and pg_get_constraintdef(oid) like '%completion_ack%'
    loop
        execute format('alter table public.task_notifications drop constraint %I', c.conname);
    end loop;
end
$do$;
alter table public.task_notifications add constraint task_notifications_kind_check check (kind in
    ('assignment', 'reminder_1', 'reminder_2', 'reminder_3', 'escalation',
     'completion_ack', 'completion_creator', 'completion_manager'));

-- Messages that belong to a task AFTER it is completed: never cancelled by completion.
create or replace function public.is_followup_kind(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
    select p_kind in ('completion_ack', 'completion_creator', 'completion_manager');
$$;

-- ================================================================ re-check before sending
create or replace function public.notification_still_valid(p_notification_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select to_jsonb(coalesce((
        select n.status = 'sending' and (public.is_followup_kind(n.kind) or t.status = 'pending')
        from public.task_notifications n join public.tasks t on t.id = n.task_id
        where n.id = p_notification_id), false));
$$;

-- Same as 009, plus who completed the task (for the completion message).
create or replace function public.notification_json(p_notification_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select jsonb_build_object(
        'id', n.id, 'task_id', n.task_id, 'kind', n.kind, 'status', n.status,
        'recipient_number', n.recipient_number, 'attempt_count', n.attempt_count,
        'next_attempt_at', n.next_attempt_at, 'wa_message_id', n.wa_message_id,
        'force_template', n.force_template,
        'recipient', public.employee_json(n.recipient_id),
        'completer', public.employee_json(t.completed_by),
        'task', public.task_json(n.task_id))
    from public.task_notifications n join public.tasks t on t.id = n.task_id
    where n.id = p_notification_id;
$$;

-- 131047 resend (009): completion messages qualify too.
create or replace function public.requeue_as_template(p_wa_message_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id uuid;
begin
    update public.task_notifications n
       set status = 'queued', force_template = true, next_attempt_at = now(), lease_until = null,
           wa_message_id = null, failed_at = null
      from public.tasks t
     where n.wa_message_id = p_wa_message_id and t.id = n.task_id
       and n.status = 'failed' and n.channel = 'text' and not n.force_template
       and n.kind <> 'completion_ack'
       and (t.status = 'pending' or n.kind in ('completion_creator', 'completion_manager'))
    returning n.id into v_id;
    if v_id is not null then
        perform public.log_activity(n.task_id, 'resend_as_template', null, jsonb_build_object('kind', n.kind))
           from public.task_notifications n where n.id = v_id;
    end if;
    return to_jsonb(v_id);
end;
$$;

-- ================================================================ completion (same as 008, plus notices)
create or replace function public.complete_task(
    p_task_id uuid, p_actor_id uuid, p_message_id text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task      public.tasks;
    v_actor     public.employees;
    v_ack_id    uuid;
    v_assignee  public.employees;
    v_mgr_id    uuid;
    v_notice    uuid;
    v_notices   uuid[] := '{}';
begin
    select * into v_task from public.tasks where id = p_task_id for update;
    if v_task.id is null then
        return jsonb_build_object('result', 'not_found');
    end if;

    select * into v_actor from public.employees where id = p_actor_id and is_active;

    if v_actor.id is null or not public.can_manage_task(v_actor.id, v_task.id) then
        perform public.log_activity(v_task.id, 'completion_rejected_unauthorized', v_actor.id,
                                    jsonb_build_object('message_id', p_message_id));
        return jsonb_build_object('result', 'unauthorized', 'task', public.task_json(v_task.id));
    end if;

    if v_task.status = 'completed' then
        return jsonb_build_object('result', 'already_completed', 'task', public.task_json(v_task.id));
    elsif v_task.status = 'cancelled' then
        return jsonb_build_object('result', 'cancelled', 'task', public.task_json(v_task.id));
    end if;

    update public.tasks
       set status = 'completed', completed_at = now(), completed_by = v_actor.id,
           completion_message_id = p_message_id
     where id = v_task.id;

    -- Stop every reminder/escalation that has not gone out yet.
    update public.task_notifications
       set status = 'cancelled', lease_until = null
     where task_id = v_task.id and status in ('queued', 'sending') and not public.is_followup_kind(kind);

    if p_message_id is not null then
        insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
        values (v_task.id, 'completion_ack', v_actor.id, v_actor.whatsapp_number)
        on conflict on constraint task_notifications_task_kind_uq do nothing
        returning id into v_ack_id;
    end if;

    -- Tell the task's creator and the assignee's reporting manager that it is done
    -- (never the person who completed it, and nobody twice).
    if v_task.assigned_by is not null and v_task.assigned_by <> v_actor.id then
        insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
        select v_task.id, 'completion_creator', e.id, e.whatsapp_number
          from public.employees e where e.id = v_task.assigned_by and e.is_active
        on conflict on constraint task_notifications_task_kind_uq do nothing
        returning id into v_notice;
        if v_notice is not null then v_notices := v_notices || v_notice; end if;
    end if;
    select * into v_assignee from public.employees where id = v_task.assigned_to;
    v_mgr_id := v_assignee.team_leader_id;
    if v_mgr_id is not null and v_mgr_id <> v_actor.id and v_mgr_id is distinct from v_task.assigned_by then
        v_notice := null;
        insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
        select v_task.id, 'completion_manager', e.id, e.whatsapp_number
          from public.employees e where e.id = v_mgr_id and e.is_active
        on conflict on constraint task_notifications_task_kind_uq do nothing
        returning id into v_notice;
        if v_notice is not null then v_notices := v_notices || v_notice; end if;
    end if;

    perform public.log_activity(v_task.id, 'task_completed', v_actor.id,
        jsonb_build_object('message_id', p_message_id,
                           'source', case when p_message_id is null then 'web' else 'whatsapp' end,
                           'was_overdue', v_task.due_at is not null and v_task.due_at < now()));

    return jsonb_build_object('result', 'completed', 'task', public.task_json(v_task.id),
                              'ack_notification_id', v_ack_id,
                              'completion_notice_ids', to_jsonb(v_notices));
end;
$$;

-- ================================================================ scheduler (same as 008; follow-ups not cancelled)
create or replace function public.claim_due_notifications(
    p_now timestamptz default now(),
    p_reminder_1_min integer default 60,
    p_reminder_2_min integer default 120,
    p_reminder_3_min integer default 180,
    p_escalation_min integer default 240,
    p_limit integer default 50,
    p_lease_seconds integer default 120,
    p_max_attempts integer default 5)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_ids  uuid[];
begin
    -- Overdue is its own rule (due time), separate from the 4-hour escalation.
    with o as (
        update public.tasks set overdue_at = p_now
         where status = 'pending' and due_at is not null and due_at < p_now and overdue_at is null
        returning id, due_at
    )
    insert into public.task_activity_logs (task_id, action, metadata)
    select id, 'task_overdue', jsonb_build_object('due_at', due_at) from o;

    update public.task_notifications
       set status = 'failed', failed_at = p_now, lease_until = null,
           last_error = coalesce(last_error, 'lease expired too many times')
     where status = 'sending' and lease_until < p_now and attempt_count >= p_max_attempts;

    with due as (
        select t.id, t.assigned_to,
               case when t.assigned_by = t.assigned_to then a.team_leader_id else t.assigned_by end as escalate_to,
               extract(epoch from (p_now - greatest(t.start_at, t.created_at))) / 60.0 as age_min
        from public.tasks t
        join public.employees a on a.id = t.assigned_to
        where t.status = 'pending'
          and greatest(t.start_at, t.created_at) <= p_now - make_interval(mins => p_reminder_1_min)
    ),
    stages as (
        select d.*, s.kind, s.ord
        from due d
        cross join (values ('reminder_1', p_reminder_1_min, 1), ('reminder_2', p_reminder_2_min, 2),
                           ('reminder_3', p_reminder_3_min, 3), ('escalation', p_escalation_min, 4))
             as s(kind, threshold, ord)
        where d.age_min >= s.threshold
    ),
    per_task as (
        select id, max(ord) filter (where ord <= 3) as max_rem, bool_or(ord = 4) as esc_due
        from stages group by id
    )
    insert into public.task_notifications
        (task_id, kind, recipient_id, recipient_number, status, next_attempt_at, last_error)
    select s.id, s.kind,
           case when s.kind = 'escalation' then s.escalate_to else s.assigned_to end,
           coalesce(e.whatsapp_number, '-'),
           case when s.kind = 'escalation' and e.id is null then 'skipped'
                when s.kind = 'escalation' then 'queued'
                when s.ord = p.max_rem and not p.esc_due then 'queued'
                else 'skipped' end,
           p_now,
           case when s.kind = 'escalation' and e.id is null
                then 'no escalation recipient: self-assigned task and no reporting manager' end
    from stages s
    join per_task p on p.id = s.id
    left join public.employees e on e.id = case when s.kind = 'escalation' then s.escalate_to else s.assigned_to end
    on conflict on constraint task_notifications_task_kind_uq do nothing;

    update public.task_notifications n
       set status = 'cancelled', lease_until = null
      from public.tasks t
     where n.task_id = t.id and t.status <> 'pending'
       and n.status = 'queued' and not public.is_followup_kind(n.kind);

    with c as (
        select n.id
        from public.task_notifications n
        where (n.status = 'queued' and n.next_attempt_at <= p_now)
           or (n.status = 'sending' and n.lease_until < p_now)
        order by n.next_attempt_at
        limit p_limit
        for update skip locked
    ), u as (
        update public.task_notifications n
           set status = 'sending', attempt_count = n.attempt_count + 1,
               lease_until = p_now + make_interval(secs => p_lease_seconds)
          from c where n.id = c.id
        returning n.id
    )
    select array_agg(id) into v_ids from u;

    if v_ids is null then
        return '[]'::jsonb;
    end if;
    return (select coalesce(jsonb_agg(public.notification_json(x) order by x), '[]'::jsonb)
            from unnest(v_ids) as x);
end;
$$;

-- ================================================================ Reminders page: Completions filter (same as 009 otherwise)
create or replace function public.web_list_notifications(p_actor uuid, p_filters jsonb default '{}'::jsonb,
                                                         p_limit integer default 100, p_offset integer default 0)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_actor public.employees;
    v_f     jsonb := coalesce(p_filters, '{}'::jsonb);
    v_kind  text := coalesce(nullif(v_f->>'kind', ''), 'all');
    v_total bigint;
    v_rows  jsonb;
begin
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_actor.id is null then
        return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
    end if;

    with vis as (
        select n.* from public.task_notifications n join public.tasks t on t.id = n.task_id
        where (v_actor.role = 'admin' or t.assigned_to = v_actor.id or t.assigned_by = v_actor.id
               or t.assigned_to in (select public.subordinate_ids(v_actor.id)))
          and (v_kind = 'all'
               or (v_kind = 'reminder' and n.kind like 'reminder_%')
               or (v_kind = 'escalation' and n.kind = 'escalation')
               or (v_kind = 'assignment' and n.kind = 'assignment')
               or (v_kind = 'completion' and n.kind like 'completion_%'))
          and (nullif(v_f->>'status', '') is null or n.status = v_f->>'status')
          and (nullif(v_f->>'task_id', '') is null or n.task_id = (v_f->>'task_id')::uuid)
          and (nullif(v_f->>'date_from', '') is null or n.created_at >= (v_f->>'date_from')::timestamptz)
          and (nullif(v_f->>'date_to', '') is null or n.created_at < (v_f->>'date_to')::timestamptz)
    )
    select (select count(*) from vis),
           coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb)
      into v_total, v_rows
      from (select v.created_at, jsonb_build_object(
                'id', v.id, 'kind', v.kind, 'status', v.status, 'channel', v.channel,
                'attempt_count', v.attempt_count, 'last_error', v.last_error, 'wa_message_id', v.wa_message_id,
                'created_at', v.created_at, 'sent_at', v.sent_at, 'delivered_at', v.delivered_at,
                'read_at', v.read_at, 'failed_at', v.failed_at, 'recipient_number', v.recipient_number,
                'force_template', v.force_template,
                'recipient', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = v.recipient_id),
                'task', (select jsonb_build_object('id', t.id, 'short_ref', t.short_ref, 'title', t.title)
                           from public.tasks t where t.id = v.task_id)) as j
            from vis v order by v.created_at desc
            limit greatest(1, least(coalesce(p_limit, 100), 500)) offset greatest(coalesce(p_offset, 0), 0)) x;

    return jsonb_build_object('total', coalesce(v_total, 0), 'rows', v_rows);
end;
$$;

-- ================================================================ security (same model as 005 / 008)
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
