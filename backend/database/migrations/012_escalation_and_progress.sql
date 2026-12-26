-- 012: escalation always finds a recipient, IN PROGRESS from WhatsApp, team (Sales / Operations).
--
-- Root cause fixed here: for a self-assigned task the scheduler sent the escalation only to the
-- assignee's direct "reports to" person. Anyone with nobody above them (e.g. an Admin) got the
-- escalation row saved as 'skipped' ("no escalation recipient") and nothing was sent.
--
-- Escalation recipient now (public.escalation_recipient):
--   1. The task's creator, when someone else created it (unchanged rule).
--   2. Self-assigned (or creator inactive): the first active person up the assignee's
--      reports-to chain (TL -> Manager -> Admin).
--   3. Nobody above them: the assignee themselves, so an escalation is never silently skipped.
--
-- In Progress: reminders and escalation are only for tasks still Not Started. Replying
-- IN PROGRESS (or setting it in the web app) records started_at and stops the queued ones.
-- Overdue tracking (due time) is unchanged.
--
-- Safe to re-run.

-- ================================================================ columns
alter table public.tasks     add column if not exists started_at timestamptz;
alter table public.employees add column if not exists team text;
alter table public.employees drop constraint if exists employees_team_check;
alter table public.employees add constraint employees_team_check
    check (team is null or team in ('management', 'sales', 'operations'));

-- ================================================================ escalation recipient
create or replace function public.escalation_recipient(p_task_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
    with recursive t as (
        select tk.assigned_to, tk.assigned_by from public.tasks tk where tk.id = p_task_id
    ),
    creator as (
        select e.id from t join public.employees e on e.id = t.assigned_by
         where t.assigned_by is distinct from t.assigned_to and e.is_active
    ),
    chain(id, depth) as (
        select a.team_leader_id, 1 from t join public.employees a on a.id = t.assigned_to
         where a.team_leader_id is not null
        union all
        select e.team_leader_id, c.depth + 1 from chain c join public.employees e on e.id = c.id
         where e.team_leader_id is not null and c.depth < 10
    ),
    boss as (
        select c.id from chain c join public.employees e on e.id = c.id, t
         where e.is_active and c.id <> t.assigned_to
         order by c.depth limit 1
    )
    select coalesce((select id from creator), (select id from boss), (select assigned_to from t));
$$;

-- ================================================================ employee JSON (+ team)
create or replace function public.employee_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when e.id is null then null else jsonb_build_object(
        'id', e.id, 'name', e.name, 'whatsapp_number', e.whatsapp_number, 'role', e.role,
        'team_leader_id', e.team_leader_id, 'is_active', e.is_active,
        'last_inbound_at', e.last_inbound_at, 'email', e.email, 'designation', e.designation,
        'team', e.team) end
    from (select p_id as pid) x left join public.employees e on e.id = x.pid;
$$;

-- task JSON (+ started_at); otherwise same as 008.
create or replace function public.task_json(p_task_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'short_ref', t.short_ref, 'task_text', t.task_text, 'status', t.status,
        'title', t.title, 'description', t.description, 'priority', t.priority, 'progress', t.progress,
        'display_status', public.task_display_status(t.status, t.progress, t.due_at),
        'start_at', t.start_at, 'due_at', t.due_at, 'overdue_at', t.overdue_at,
        'started_at', t.started_at,
        'reminder_count', t.reminder_count, 'last_reminder_at', t.last_reminder_at,
        'escalation_count', case when t.escalation_sent_at is null then 0 else 1 end,
        'escalation_sent_at', t.escalation_sent_at,
        'completed_at', t.completed_at, 'completed_by', t.completed_by,
        'cancelled_at', t.cancelled_at, 'cancelled_by', t.cancelled_by,
        'source_message_id', t.source_message_id, 'channel', t.channel, 'group_id', t.group_id,
        'created_at', t.created_at,
        'client', case when t.client_id is null then null
                       else (select jsonb_build_object('id', c.id, 'name', c.name)
                               from public.clients c where c.id = t.client_id) end,
        'assignee', public.employee_json(t.assigned_to),
        'assigner', public.employee_json(t.assigned_by)) end
    from (select p_task_id as tid) x left join public.tasks t on t.id = x.tid;
$$;

-- ================================================================ re-check before sending
-- Reminders and escalation only while the task is pending AND not started.
create or replace function public.notification_still_valid(p_notification_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select to_jsonb(coalesce((
        select n.status = 'sending' and (
               public.is_followup_kind(n.kind)
            or (t.status = 'pending' and (t.progress = 'not_started'
                                          or not (n.kind like 'reminder_%' or n.kind = 'escalation'))))
        from public.task_notifications n join public.tasks t on t.id = n.task_id
        where n.id = p_notification_id), false));
$$;

-- ================================================================ scheduler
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
        select t.id, t.assigned_to, public.escalation_recipient(t.id) as escalate_to,
               extract(epoch from (p_now - greatest(t.start_at, t.created_at))) / 60.0 as age_min
        from public.tasks t
        where t.status = 'pending' and t.progress = 'not_started'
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
           case when e.id is null then 'skipped'
                when s.kind = 'escalation' then 'queued'
                when s.ord = p.max_rem and not p.esc_due then 'queued'
                else 'skipped' end,
           p_now,
           case when e.id is null then 'recipient not found' end
    from stages s
    join per_task p on p.id = s.id
    left join public.employees e on e.id = case when s.kind = 'escalation' then s.escalate_to else s.assigned_to end
    on conflict on constraint task_notifications_task_kind_uq do nothing;

    -- Closed tasks: drop everything queued except completion follow-ups.
    -- In Progress tasks: drop queued reminders and escalation.
    update public.task_notifications n
       set status = 'cancelled', lease_until = null
      from public.tasks t
     where n.task_id = t.id and n.status = 'queued'
       and ((t.status <> 'pending' and not public.is_followup_kind(n.kind))
            or (t.status = 'pending' and t.progress = 'in_progress'
                and (n.kind like 'reminder_%' or n.kind = 'escalation')));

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

-- ================================================================ IN PROGRESS (shared by web and WhatsApp)
create or replace function public.mark_task_started(p_task_id uuid, p_actor_id uuid, p_source text)
returns void
language plpgsql
set search_path = public
as $$
begin
    update public.tasks
       set progress = 'in_progress', started_at = coalesce(started_at, now())
     where id = p_task_id;
    update public.task_notifications
       set status = 'cancelled', lease_until = null
     where task_id = p_task_id and status = 'queued'
       and (kind like 'reminder_%' or kind = 'escalation');
    perform public.log_activity(p_task_id, 'status_changed', p_actor_id,
                                jsonb_build_object('from', 'not_started', 'to', 'in_progress', 'source', p_source));
end;
$$;

-- WhatsApp "IN PROGRESS": only the assignee. Results: started | already_in_progress |
-- already_completed | cancelled | unauthorized | not_found.
create or replace function public.whatsapp_start_task(p_task_id uuid, p_actor_id uuid,
                                                      p_message_id text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task public.tasks;
begin
    select * into v_task from public.tasks where id = p_task_id for update;
    if v_task.id is null then
        return jsonb_build_object('result', 'not_found');
    end if;
    if v_task.assigned_to is distinct from p_actor_id
       or not exists (select 1 from public.employees where id = p_actor_id and is_active) then
        perform public.log_activity(v_task.id, 'progress_rejected_unauthorized', p_actor_id,
                                    jsonb_build_object('message_id', p_message_id));
        return jsonb_build_object('result', 'unauthorized', 'task', public.task_json(v_task.id));
    end if;
    if v_task.status = 'completed' then
        return jsonb_build_object('result', 'already_completed', 'task', public.task_json(v_task.id));
    elsif v_task.status = 'cancelled' then
        return jsonb_build_object('result', 'cancelled', 'task', public.task_json(v_task.id));
    elsif v_task.progress = 'in_progress' then
        return jsonb_build_object('result', 'already_in_progress', 'task', public.task_json(v_task.id));
    end if;
    perform public.mark_task_started(v_task.id, p_actor_id, 'whatsapp');
    return jsonb_build_object('result', 'started', 'task', public.task_json(v_task.id));
end;
$$;

-- Web status change (same permissions as 008); In Progress records started_at and stops reminders.
create or replace function public.web_set_progress(p_actor uuid, p_task_id uuid, p_progress text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task public.tasks;
begin
    if p_progress not in ('not_started', 'in_progress') then
        return jsonb_build_object('ok', false, 'error', 'invalid_status');
    end if;
    select * into v_task from public.tasks where id = p_task_id for update;
    if v_task.id is null or not public.can_view_task(p_actor, p_task_id) then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    if not public.can_manage_task(p_actor, p_task_id) then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if v_task.status <> 'pending' then
        return jsonb_build_object('ok', false, 'error', 'task_closed');
    end if;
    if v_task.progress <> p_progress then
        if p_progress = 'in_progress' then
            perform public.mark_task_started(p_task_id, p_actor, 'web');
        else
            update public.tasks set progress = p_progress where id = p_task_id;
            perform public.log_activity(p_task_id, 'status_changed', p_actor,
                                        jsonb_build_object('from', v_task.progress, 'to', p_progress, 'source', 'web'));
        end if;
    end if;
    return jsonb_build_object('ok', true, 'task', public.task_json(p_task_id));
end;
$$;

-- ================================================================ completion
-- Same as 010, except a WhatsApp "Done" (p_message_id given) is accepted only from the assignee.
-- Completing from the web app keeps the 008 permissions (assignee, creator, people above, Admin).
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

    if v_actor.id is null or not public.can_manage_task(v_actor.id, v_task.id)
       or (p_message_id is not null and v_task.assigned_to <> v_actor.id) then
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

    update public.task_notifications
       set status = 'cancelled', lease_until = null
     where task_id = v_task.id and status in ('queued', 'sending') and not public.is_followup_kind(kind);

    if p_message_id is not null then
        insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
        values (v_task.id, 'completion_ack', v_actor.id, v_actor.whatsapp_number)
        on conflict on constraint task_notifications_task_kind_uq do nothing
        returning id into v_ack_id;
    end if;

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

-- ================================================================ employees: team
-- Same as 008, plus p_data->>'team' (management | sales | operations | empty).
create or replace function public.web_upsert_employee(p_actor uuid, p_data jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_admin    public.employees;
    v_id       uuid := nullif(p_data->>'id', '')::uuid;
    v_reports  uuid := nullif(p_data->>'reports_to', '')::uuid;
    v_role     text := coalesce(nullif(p_data->>'role', ''), 'employee');
    v_number   text := regexp_replace(coalesce(p_data->>'whatsapp_number', ''), '\D', '', 'g');
    v_email    text := nullif(lower(btrim(coalesce(p_data->>'email', ''))), '');
    v_active   boolean := coalesce((p_data->>'is_active')::boolean, true);
    v_team     text := nullif(lower(btrim(coalesce(p_data->>'team', ''))), '');
begin
    select * into v_admin from public.employees where id = p_actor and is_active;
    if v_admin.id is null or v_admin.role <> 'admin' then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if length(v_number) = 10 then
        v_number := '91' || v_number;
    end if;
    if v_role not in ('employee', 'team_leader', 'manager', 'admin') then
        return jsonb_build_object('ok', false, 'error', 'invalid_role');
    end if;
    if v_team is not null and v_team not in ('management', 'sales', 'operations') then
        return jsonb_build_object('ok', false, 'error', 'invalid_team');
    end if;
    if v_reports is not null and (v_reports = v_id
        or (v_id is not null and public.is_subordinate(v_id, v_reports))) then
        return jsonb_build_object('ok', false, 'error', 'reporting_cycle');
    end if;
    if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
        return jsonb_build_object('ok', false, 'error', 'invalid_email');
    end if;
    if v_id is not null and v_id = p_actor and (v_role <> 'admin' or not v_active) then
        return jsonb_build_object('ok', false, 'error', 'cannot_demote_self');
    end if;

    begin
        if v_id is null then
            insert into public.employees (name, whatsapp_number, email, role, team_leader_id, designation,
                                          is_active, team)
            values (btrim(p_data->>'name'), v_number, v_email, v_role, v_reports,
                    nullif(btrim(coalesce(p_data->>'designation', '')), ''), v_active, v_team)
            returning id into v_id;
            perform public.log_activity(null, 'employee_created', p_actor, jsonb_build_object('employee_id', v_id));
        else
            update public.employees
               set name = btrim(p_data->>'name'), whatsapp_number = v_number, role = v_role,
                   email = v_email, team_leader_id = v_reports, is_active = v_active, team = v_team,
                   designation = nullif(btrim(coalesce(p_data->>'designation', '')), ''),
                   auth_user_id = case when email is distinct from v_email then null else auth_user_id end
             where id = v_id;
            if not found then
                return jsonb_build_object('ok', false, 'error', 'not_found');
            end if;
            perform public.log_activity(null, 'employee_updated', p_actor, jsonb_build_object('employee_id', v_id));
        end if;
    exception
        when unique_violation then
            return jsonb_build_object('ok', false, 'error', 'duplicate', 'detail', sqlerrm);
        when check_violation then
            return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', sqlerrm);
        when foreign_key_violation then
            return jsonb_build_object('ok', false, 'error', 'invalid_reports_to');
    end;
    return jsonb_build_object('ok', true, 'employee', public.employee_json(v_id));
end;
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
