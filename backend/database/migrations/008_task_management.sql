-- 008_task_management.sql
-- Web task management: roles (adds Manager), login link, clients, rich task fields (client, title,
-- description, start/due, priority, progress), reminders counted from the START time, overdue
-- tracking, reporting hierarchy, the functions the web API calls, and read-only RLS for logged-in users.
--
-- Additive and re-runnable. Nothing is dropped; existing WhatsApp flows keep working.
-- Run AFTER 002-007. If you ever re-run 005_security.sql, run this file again afterwards
-- (005 revokes the read grants this file gives to logged-in users).

-- ================================================================ employees
alter table public.employees drop constraint if exists employees_role_check;
alter table public.employees add constraint employees_role_check
    check (role in ('employee', 'team_leader', 'manager', 'admin'));   -- 'employee' is shown as "User"

alter table public.employees add column if not exists email        text;
alter table public.employees add column if not exists auth_user_id uuid;
alter table public.employees add column if not exists designation  text;

create unique index if not exists employees_email_uq   on public.employees (lower(btrim(email))) where email is not null;
create unique index if not exists employees_auth_uq    on public.employees (auth_user_id) where auth_user_id is not null;
create index        if not exists employees_reports_idx on public.employees (team_leader_id);

-- team_leader_id is the generic "reports to" link (User -> TL, TL -> Manager, Manager -> Admin).
alter table public.employees drop constraint if exists employees_not_self_report;
alter table public.employees add constraint employees_not_self_report
    check (team_leader_id is null or team_leader_id <> id);

-- ================================================================ clients
create table if not exists public.clients (
    id              uuid primary key default gen_random_uuid(),
    name            text not null check (length(btrim(name)) between 1 and 120),
    contact_person  text check (contact_person is null or length(contact_person) <= 120),
    contact_email   text check (contact_email is null or length(contact_email) <= 200),
    contact_phone   text check (contact_phone is null or length(contact_phone) <= 40),
    notes           text check (notes is null or length(notes) <= 2000),
    is_active       boolean not null default true,
    created_by      uuid references public.employees (id) on delete set null,
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);
create unique index if not exists clients_name_uq on public.clients (lower(btrim(name)));

drop trigger if exists clients_updated_at on public.clients;
create trigger clients_updated_at before update on public.clients
    for each row execute function public.set_updated_at();

-- ================================================================ tasks
alter table public.tasks add column if not exists client_id        uuid references public.clients (id);
alter table public.tasks add column if not exists title            text;
alter table public.tasks add column if not exists description      text;
alter table public.tasks add column if not exists start_at         timestamptz;
alter table public.tasks add column if not exists due_at           timestamptz;
alter table public.tasks add column if not exists priority         text not null default 'medium';
alter table public.tasks add column if not exists progress         text not null default 'not_started';
alter table public.tasks add column if not exists last_reminder_at timestamptz;
alter table public.tasks add column if not exists overdue_at       timestamptz;   -- first time seen past due
alter table public.tasks add column if not exists cancelled_at     timestamptz;
alter table public.tasks add column if not exists cancelled_by     uuid references public.employees (id);

-- Backfill rows created before this migration (WhatsApp tasks).
update public.tasks set start_at = created_at where start_at is null;
update public.tasks set title = left(task_text, 200) where title is null;
update public.tasks t set last_reminder_at = x.sent_at
  from (select task_id, max(sent_at) as sent_at from public.task_notifications
         where kind like 'reminder_%' and sent_at is not null group by task_id) x
 where x.task_id = t.id and t.last_reminder_at is null;

alter table public.tasks alter column start_at set default now();
alter table public.tasks alter column start_at set not null;
alter table public.tasks alter column title set not null;

alter table public.tasks drop constraint if exists tasks_priority_check;
alter table public.tasks add constraint tasks_priority_check check (priority in ('low', 'medium', 'high', 'urgent'));
alter table public.tasks drop constraint if exists tasks_progress_check;
alter table public.tasks add constraint tasks_progress_check check (progress in ('not_started', 'in_progress'));
alter table public.tasks drop constraint if exists tasks_channel_check;
alter table public.tasks add constraint tasks_channel_check check (channel in ('direct', 'group', 'admin', 'web'));
alter table public.tasks drop constraint if exists tasks_title_check;
alter table public.tasks add constraint tasks_title_check check (length(btrim(title)) between 1 and 200);
alter table public.tasks drop constraint if exists tasks_description_check;
alter table public.tasks add constraint tasks_description_check check (description is null or length(description) <= 4000);
alter table public.tasks drop constraint if exists tasks_due_after_start;
alter table public.tasks add constraint tasks_due_after_start check (due_at is null or due_at >= start_at);

create index if not exists tasks_client_idx       on public.tasks (client_id);
create index if not exists tasks_assigner_idx     on public.tasks (assigned_by);
create index if not exists tasks_created_desc_idx on public.tasks (created_at desc);
create index if not exists tasks_pending_due_idx  on public.tasks (due_at) where status = 'pending';

-- ================================================================ hierarchy
-- Everyone below p_emp in the reporting tree (not including p_emp). Depth-capped against cycles.
create or replace function public.subordinate_ids(p_emp uuid)
returns setof uuid
language sql
stable
set search_path = public
as $$
    with recursive s(id, depth) as (
        select e.id, 1 from public.employees e where e.team_leader_id = p_emp
        union all
        select e.id, s.depth + 1 from public.employees e join s on e.team_leader_id = s.id where s.depth < 10
    )
    select distinct id from s where id <> p_emp;
$$;

create or replace function public.is_subordinate(p_boss uuid, p_emp uuid)
returns boolean
language sql
stable
set search_path = public
as $$
    select exists (select 1 from public.subordinate_ids(p_boss) x where x = p_emp);
$$;

-- Who may assign a task to whom: self always; Admin anyone; Manager/TL anyone below them.
create or replace function public.can_assign(p_actor uuid, p_assignee uuid)
returns boolean
language sql
stable
set search_path = public
as $$
    select coalesce((
        select a.is_active and b.is_active and (
               a.id = b.id
            or a.role = 'admin'
            or (a.role in ('manager', 'team_leader') and public.is_subordinate(a.id, b.id)))
        from public.employees a, public.employees b
        where a.id = p_actor and b.id = p_assignee), false);
$$;

-- See a task: Admin all; the assignee; the creator; anyone above the assignee.
create or replace function public.can_view_task(p_actor uuid, p_task_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
    select coalesce((
        select e.is_active and (
               e.role = 'admin' or t.assigned_to = e.id or t.assigned_by = e.id
            or public.is_subordinate(e.id, t.assigned_to))
        from public.tasks t, public.employees e
        where t.id = p_task_id and e.id = p_actor), false);
$$;

-- Change status / complete: Admin, assignee, creator, or anyone above the assignee.
create or replace function public.can_manage_task(p_actor uuid, p_task_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
    select public.can_view_task(p_actor, p_task_id);
$$;

create or replace function public.task_display_status(p_status text, p_progress text, p_due timestamptz,
                                                     p_now timestamptz default now())
returns text
language sql
stable
as $$
    select case
        when p_status = 'completed' then 'completed'
        when p_status = 'cancelled' then 'cancelled'
        when p_due is not null and p_due < p_now then 'overdue'
        else p_progress end;
$$;

-- ================================================================ JSON helpers (extended)
create or replace function public.employee_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when e.id is null then null else jsonb_build_object(
        'id', e.id, 'name', e.name, 'whatsapp_number', e.whatsapp_number, 'role', e.role,
        'team_leader_id', e.team_leader_id, 'is_active', e.is_active,
        'last_inbound_at', e.last_inbound_at, 'email', e.email, 'designation', e.designation) end
    from (select p_id as pid) x left join public.employees e on e.id = x.pid;
$$;

create or replace function public.client_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when c.id is null then null else jsonb_build_object(
        'id', c.id, 'name', c.name, 'contact_person', c.contact_person, 'contact_email', c.contact_email,
        'contact_phone', c.contact_phone, 'notes', c.notes, 'is_active', c.is_active,
        'created_at', c.created_at) end
    from (select p_id as pid) x left join public.clients c on c.id = x.pid;
$$;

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

-- Compact row for tables/lists (no phone numbers).
create or replace function public.task_row_json(t public.tasks, p_actor uuid default null)
returns jsonb
language sql
stable
set search_path = public
as $$
    select jsonb_build_object(
        'id', t.id, 'short_ref', t.short_ref, 'title', t.title, 'status', t.status,
        'progress', t.progress, 'priority', t.priority,
        'display_status', public.task_display_status(t.status, t.progress, t.due_at),
        'client', (select jsonb_build_object('id', c.id, 'name', c.name) from public.clients c where c.id = t.client_id),
        'created_by', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = t.assigned_by),
        'assigned_to', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = t.assigned_to),
        'created_at', t.created_at, 'start_at', t.start_at, 'due_at', t.due_at,
        'completed_at', t.completed_at, 'overdue_at', t.overdue_at,
        'reminder_count', t.reminder_count, 'last_reminder_at', t.last_reminder_at,
        'escalation_count', case when t.escalation_sent_at is null then 0 else 1 end,
        'last_escalation_at', t.escalation_sent_at, 'channel', t.channel,
        'can_manage', case when p_actor is null then false
                           else t.status = 'pending' and public.can_manage_task(p_actor, t.id) end);
$$;

-- ================================================================ WhatsApp task creation (kept, title filled)
create or replace function public.create_task(
    p_assigned_by uuid, p_assigned_to uuid, p_task_text text,
    p_source_message_id text default null, p_channel text default 'direct', p_group_id text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_assigner  public.employees;
    v_assignee  public.employees;
    v_task_id   uuid;
    v_notif_id  uuid;
begin
    select * into v_assigner from public.employees where id = p_assigned_by and is_active;
    if v_assigner.id is null or v_assigner.role not in ('team_leader', 'manager', 'admin') then
        return jsonb_build_object('created', false, 'error', 'unauthorized_assigner');
    end if;

    select * into v_assignee from public.employees where id = p_assigned_to and is_active;
    if v_assignee.id is null then
        return jsonb_build_object('created', false, 'error', 'unknown_assignee');
    end if;

    if p_task_text is null or length(btrim(p_task_text)) = 0 then
        return jsonb_build_object('created', false, 'error', 'empty_task');
    end if;

    insert into public.tasks (task_text, title, assigned_to, assigned_by, source_message_id, channel, group_id)
    values (btrim(p_task_text), left(btrim(p_task_text), 200), p_assigned_to, p_assigned_by,
            p_source_message_id, coalesce(p_channel, 'direct'), p_group_id)
    on conflict on constraint tasks_source_assignee_uq do nothing
    returning id into v_task_id;

    if v_task_id is null then
        select id into v_task_id from public.tasks
         where source_message_id = p_source_message_id and assigned_to = p_assigned_to;
        return jsonb_build_object('created', false, 'duplicate', true,
                                  'task', public.task_json(v_task_id));
    end if;

    insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
    values (v_task_id, 'assignment', v_assignee.id, v_assignee.whatsapp_number)
    returning id into v_notif_id;

    perform public.log_activity(v_task_id, 'task_created', p_assigned_by,
        jsonb_build_object('assigned_to', p_assigned_to, 'source_message_id', p_source_message_id,
                           'channel', coalesce(p_channel, 'direct')));

    return jsonb_build_object('created', true, 'task', public.task_json(v_task_id),
                              'notification_id', v_notif_id);
end;
$$;

-- ================================================================ completion (wider authorization)
-- Same as before, plus: anyone above the assignee may close it, and a completion made in the web
-- app (p_message_id is null) does not send the WhatsApp "completed" acknowledgement.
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
     where task_id = v_task.id and status in ('queued', 'sending') and kind <> 'completion_ack';

    if p_message_id is not null then
        insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
        values (v_task.id, 'completion_ack', v_actor.id, v_actor.whatsapp_number)
        on conflict on constraint task_notifications_task_kind_uq do nothing
        returning id into v_ack_id;
    end if;

    perform public.log_activity(v_task.id, 'task_completed', v_actor.id,
        jsonb_build_object('message_id', p_message_id,
                           'source', case when p_message_id is null then 'web' else 'whatsapp' end,
                           'was_overdue', v_task.due_at is not null and v_task.due_at < now()));

    return jsonb_build_object('result', 'completed', 'task', public.task_json(v_task.id),
                              'ack_notification_id', v_ack_id);
end;
$$;

-- ================================================================ scheduler (start-time based)
-- Same safety rules as 003 (catch-up, SKIP LOCKED, leases), with three changes:
--  * reminders count from the task's reference time = greatest(start_at, created_at), so a task
--    whose start time is in the future gets no reminder before it starts, and a task created
--    with a start time in the past is not escalated the moment it is created;
--  * a self-assigned task escalates to the person's reporting manager (skipped if there is none);
--  * tasks past their due time get overdue_at stamped once and an activity-log entry.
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
       and n.status = 'queued' and n.kind <> 'completion_ack';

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

-- record_send_result: identical to 003, plus tasks.last_reminder_at.
create or replace function public.record_send_result(
    p_notification_id uuid, p_success boolean, p_wa_message_id text default null,
    p_channel text default null, p_error text default null, p_retryable boolean default false,
    p_max_attempts integer default 5, p_backoff_seconds integer default 60,
    p_body text default null, p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_n       public.task_notifications;
    v_status  text;
begin
    select * into v_n from public.task_notifications where id = p_notification_id for update;
    if v_n.id is null then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;

    if p_success then
        update public.task_notifications
           set status = 'sent', sent_at = p_now, wa_message_id = coalesce(p_wa_message_id, wa_message_id),
               channel = p_channel, last_error = null, lease_until = null
         where id = v_n.id;

        if v_n.kind like 'reminder_%' then
            update public.tasks
               set reminder_count = greatest(reminder_count, substring(v_n.kind from '\d')::int),
                   last_reminder_at = greatest(coalesce(last_reminder_at, p_now), p_now)
             where id = v_n.task_id;
        elsif v_n.kind = 'escalation' then
            update public.tasks set escalation_sent_at = coalesce(escalation_sent_at, p_now)
             where id = v_n.task_id;
        end if;

        insert into public.whatsapp_messages
            (wa_message_id, direction, to_number, type, body, related_task_id, received_at, processed_status)
        values (p_wa_message_id, 'outbound', v_n.recipient_number, p_channel, p_body, v_n.task_id, p_now, 'sent')
        on conflict (wa_message_id) do nothing;

        perform public.log_activity(v_n.task_id, 'notification_sent', null,
            jsonb_build_object('kind', v_n.kind, 'channel', p_channel, 'wa_message_id', p_wa_message_id,
                               'attempt', v_n.attempt_count, 'recipient_id', v_n.recipient_id));
        return jsonb_build_object('ok', true, 'status', 'sent');
    end if;

    if v_n.status = 'cancelled' then
        v_status := 'cancelled';
    elsif p_retryable and v_n.attempt_count < p_max_attempts then
        v_status := 'queued';
    else
        v_status := 'failed';
    end if;

    update public.task_notifications
       set status = v_status, last_error = left(p_error, 2000), lease_until = null,
           failed_at = case when v_status = 'failed' then p_now else failed_at end,
           next_attempt_at = case when v_status = 'queued'
               then p_now + make_interval(secs => p_backoff_seconds * power(2, greatest(v_n.attempt_count - 1, 0))::int)
               else next_attempt_at end
     where id = v_n.id;

    perform public.log_activity(v_n.task_id,
        case v_status when 'queued' then 'notification_retry_scheduled'
                      when 'failed' then 'notification_failed' else 'notification_cancelled' end,
        null, jsonb_build_object('kind', v_n.kind, 'error', left(p_error, 500), 'attempt', v_n.attempt_count,
                                 'recipient_id', v_n.recipient_id));
    return jsonb_build_object('ok', false, 'status', v_status);
end;
$$;

-- Test-only: also moves the start time, which is now what reminders count from.
create or replace function public.simulate_task_age(p_ref text, p_minutes integer)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_env   text;
    v_task  jsonb;
begin
    select value into v_env from public.app_settings where key = 'environment';
    if coalesce(v_env, '') <> 'test' then
        raise exception 'simulate_task_age is disabled (app_settings.environment = %)', coalesce(v_env, 'null');
    end if;
    if p_minutes is null or p_minutes < 0 or p_minutes > 10080 then
        raise exception 'p_minutes must be between 0 and 10080';
    end if;

    v_task := public.get_task_by_ref(p_ref);
    if v_task is null then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;

    update public.tasks
       set created_at = now() - make_interval(mins => p_minutes),
           start_at   = now() - make_interval(mins => p_minutes),
           due_at     = case when due_at is null then null
                             else greatest(due_at - (start_at - (now() - make_interval(mins => p_minutes))),
                                           now() - make_interval(mins => p_minutes)) end
     where id = (v_task->>'id')::uuid;
    perform public.log_activity((v_task->>'id')::uuid, 'test_age_simulated', null,
                                jsonb_build_object('minutes', p_minutes));
    return jsonb_build_object('ok', true, 'task', public.task_json((v_task->>'id')::uuid));
end;
$$;

-- ================================================================ web: identity
-- Maps a Supabase Auth user to an active employee. First login links by e-mail.
create or replace function public.web_resolve_user(p_auth_user_id uuid, p_email text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id uuid;
begin
    select id into v_id from public.employees where auth_user_id = p_auth_user_id;
    if v_id is null and p_email is not null then
        update public.employees set auth_user_id = p_auth_user_id
         where lower(btrim(email)) = lower(btrim(p_email)) and auth_user_id is null
        returning id into v_id;
        if v_id is not null then
            perform public.log_activity(null, 'login_linked', v_id, jsonb_build_object('email', p_email));
        end if;
    end if;
    if v_id is null then
        return null;
    end if;
    return (select case when e.is_active then public.employee_json(e.id) else
                   jsonb_build_object('id', e.id, 'is_active', false) end
            from public.employees e where e.id = v_id);
end;
$$;

-- ================================================================ web: people
create or replace function public.web_list_employees(p_actor uuid, p_include_inactive boolean default false)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.employee_json(e.id) || jsonb_build_object(
               'reports_to', (select jsonb_build_object('id', m.id, 'name', m.name)
                                from public.employees m where m.id = e.team_leader_id),
               'has_login', e.auth_user_id is not null,
               'can_assign', public.can_assign(p_actor, e.id))
             order by e.name), '[]'::jsonb)
    from public.employees e, public.employees a
    where a.id = p_actor and a.is_active
      and (e.is_active or p_include_inactive)
      and (a.role = 'admin' or e.id = a.id or public.is_subordinate(a.id, e.id));
$$;

create or replace function public.web_assignable(p_actor uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'role', e.role,
                                                 'is_self', e.id = p_actor)
                              order by (e.id = p_actor) desc, e.name), '[]'::jsonb)
    from public.employees e
    where e.is_active and public.can_assign(p_actor, e.id);
$$;

-- Admin only. Creates or updates an employee. p_data keys: id?, name, whatsapp_number, email,
-- role, reports_to, designation, is_active.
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
            insert into public.employees (name, whatsapp_number, email, role, team_leader_id, designation, is_active)
            values (btrim(p_data->>'name'), v_number, v_email, v_role, v_reports,
                    nullif(btrim(coalesce(p_data->>'designation', '')), ''), v_active)
            returning id into v_id;
            perform public.log_activity(null, 'employee_created', p_actor, jsonb_build_object('employee_id', v_id));
        else
            update public.employees
               set name = btrim(p_data->>'name'), whatsapp_number = v_number, role = v_role,
                   email = v_email, team_leader_id = v_reports, is_active = v_active,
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

create or replace function public.web_link_auth(p_actor uuid, p_employee uuid, p_auth_user_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
    if not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    update public.employees set auth_user_id = p_auth_user_id where id = p_employee;
    perform public.log_activity(null, 'login_created', p_actor, jsonb_build_object('employee_id', p_employee));
    return jsonb_build_object('ok', found);
end;
$$;

-- ================================================================ web: clients
create or replace function public.web_list_clients(p_actor uuid, p_include_inactive boolean default false)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.client_json(c.id) || jsonb_build_object(
               'open_tasks', (select count(*) from public.tasks t where t.client_id = c.id and t.status = 'pending'),
               'total_tasks', (select count(*) from public.tasks t where t.client_id = c.id))
             order by lower(c.name)), '[]'::jsonb)
    from public.clients c
    where exists (select 1 from public.employees a where a.id = p_actor and a.is_active)
      and (c.is_active or (p_include_inactive and
           exists (select 1 from public.employees a where a.id = p_actor and a.role = 'admin')));
$$;

create or replace function public.web_upsert_client(p_actor uuid, p_data jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id uuid := nullif(p_data->>'id', '')::uuid;
begin
    if not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    begin
        if v_id is null then
            insert into public.clients (name, contact_person, contact_email, contact_phone, notes, is_active, created_by)
            values (btrim(p_data->>'name'), nullif(btrim(coalesce(p_data->>'contact_person', '')), ''),
                    nullif(btrim(coalesce(p_data->>'contact_email', '')), ''),
                    nullif(btrim(coalesce(p_data->>'contact_phone', '')), ''),
                    nullif(btrim(coalesce(p_data->>'notes', '')), ''),
                    coalesce((p_data->>'is_active')::boolean, true), p_actor)
            returning id into v_id;
            perform public.log_activity(null, 'client_created', p_actor, jsonb_build_object('client_id', v_id));
        else
            update public.clients
               set name = btrim(p_data->>'name'),
                   contact_person = nullif(btrim(coalesce(p_data->>'contact_person', '')), ''),
                   contact_email = nullif(btrim(coalesce(p_data->>'contact_email', '')), ''),
                   contact_phone = nullif(btrim(coalesce(p_data->>'contact_phone', '')), ''),
                   notes = nullif(btrim(coalesce(p_data->>'notes', '')), ''),
                   is_active = coalesce((p_data->>'is_active')::boolean, is_active)
             where id = v_id;
            if not found then
                return jsonb_build_object('ok', false, 'error', 'not_found');
            end if;
            perform public.log_activity(null, 'client_updated', p_actor, jsonb_build_object('client_id', v_id));
        end if;
    exception
        when unique_violation then
            return jsonb_build_object('ok', false, 'error', 'duplicate');
        when check_violation or not_null_violation then
            return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', sqlerrm);
    end;
    return jsonb_build_object('ok', true, 'client', public.client_json(v_id));
end;
$$;

-- ================================================================ web: tasks
-- p_request_id makes a double-submitted form create one task only.
create or replace function public.web_create_task(
    p_actor uuid, p_assignee uuid, p_client uuid, p_title text, p_description text,
    p_start timestamptz, p_due timestamptz, p_priority text, p_request_id text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_actor     public.employees;
    v_assignee  public.employees;
    v_start     timestamptz := coalesce(p_start, now());
    v_src       text := case when nullif(btrim(coalesce(p_request_id, '')), '') is null then null
                             else 'web:' || btrim(p_request_id) end;
    v_task_id   uuid;
    v_notif_id  uuid;
begin
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_actor.id is null then
        return jsonb_build_object('created', false, 'error', 'forbidden');
    end if;
    select * into v_assignee from public.employees where id = p_assignee and is_active;
    if v_assignee.id is null then
        return jsonb_build_object('created', false, 'error', 'unknown_assignee');
    end if;
    if not public.can_assign(p_actor, p_assignee) then
        perform public.log_activity(null, 'assignment_rejected_unauthorized', p_actor,
                                    jsonb_build_object('assignee', p_assignee, 'source', 'web'));
        return jsonb_build_object('created', false, 'error', 'not_allowed_to_assign');
    end if;
    if p_client is null or not exists (select 1 from public.clients where id = p_client and is_active) then
        return jsonb_build_object('created', false, 'error', 'invalid_client');
    end if;
    if p_title is null or length(btrim(p_title)) = 0 or length(btrim(p_title)) > 200 then
        return jsonb_build_object('created', false, 'error', 'invalid_title');
    end if;
    if p_description is not null and length(p_description) > 4000 then
        return jsonb_build_object('created', false, 'error', 'invalid_description');
    end if;
    if p_due is null then
        return jsonb_build_object('created', false, 'error', 'due_required');
    end if;
    if p_due < v_start then
        return jsonb_build_object('created', false, 'error', 'due_before_start');
    end if;
    if coalesce(p_priority, 'medium') not in ('low', 'medium', 'high', 'urgent') then
        return jsonb_build_object('created', false, 'error', 'invalid_priority');
    end if;

    insert into public.tasks (task_text, title, description, client_id, assigned_to, assigned_by,
                              start_at, due_at, priority, channel, source_message_id)
    values (btrim(p_title), btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), p_client,
            p_assignee, p_actor, v_start, p_due, coalesce(p_priority, 'medium'), 'web', v_src)
    on conflict on constraint tasks_source_assignee_uq do nothing
    returning id into v_task_id;

    if v_task_id is null then
        select id into v_task_id from public.tasks where source_message_id = v_src and assigned_to = p_assignee;
        return jsonb_build_object('created', false, 'duplicate', true, 'task', public.task_json(v_task_id));
    end if;

    insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
    values (v_task_id, 'assignment', v_assignee.id, v_assignee.whatsapp_number)
    returning id into v_notif_id;

    perform public.log_activity(v_task_id, 'task_created', p_actor,
        jsonb_build_object('assigned_to', p_assignee, 'channel', 'web', 'client_id', p_client,
                           'priority', coalesce(p_priority, 'medium'), 'start_at', v_start, 'due_at', p_due));

    return jsonb_build_object('created', true, 'task', public.task_json(v_task_id),
                              'notification_id', v_notif_id);
end;
$$;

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
        update public.tasks set progress = p_progress where id = p_task_id;
        perform public.log_activity(p_task_id, 'status_changed', p_actor,
                                    jsonb_build_object('from', v_task.progress, 'to', p_progress));
    end if;
    return jsonb_build_object('ok', true, 'task', public.task_json(p_task_id));
end;
$$;

-- Cancel: Admin or the person who created the task.
create or replace function public.web_cancel_task(p_actor uuid, p_task_id uuid, p_reason text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task  public.tasks;
    v_actor public.employees;
begin
    select * into v_task from public.tasks where id = p_task_id for update;
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_task.id is null or v_actor.id is null or not public.can_view_task(p_actor, p_task_id) then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    if not (v_actor.role = 'admin' or v_task.assigned_by = v_actor.id) then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if v_task.status <> 'pending' then
        return jsonb_build_object('ok', false, 'error', 'task_closed');
    end if;
    update public.tasks set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor where id = p_task_id;
    update public.task_notifications set status = 'cancelled', lease_until = null
     where task_id = p_task_id and status in ('queued', 'sending');
    perform public.log_activity(p_task_id, 'task_cancelled', p_actor,
                                jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
    return jsonb_build_object('ok', true, 'task', public.task_json(p_task_id));
end;
$$;

-- Edit the details of an open task (Admin or creator). Reassigning is not allowed here: cancel and
-- create a new task, so the reminder history of each person stays clean.
create or replace function public.web_update_task(p_actor uuid, p_task_id uuid, p_data jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task  public.tasks;
    v_actor public.employees;
    v_due   timestamptz;
    v_client uuid;
begin
    select * into v_task from public.tasks where id = p_task_id for update;
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_task.id is null or v_actor.id is null or not public.can_view_task(p_actor, p_task_id) then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    if not (v_actor.role = 'admin' or v_task.assigned_by = v_actor.id) then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if v_task.status <> 'pending' then
        return jsonb_build_object('ok', false, 'error', 'task_closed');
    end if;
    v_due := coalesce(nullif(p_data->>'due_at', '')::timestamptz, v_task.due_at);
    v_client := coalesce(nullif(p_data->>'client_id', '')::uuid, v_task.client_id);
    if v_due is not null and v_due < v_task.start_at then
        return jsonb_build_object('ok', false, 'error', 'due_before_start');
    end if;
    if v_client is distinct from v_task.client_id
       and not exists (select 1 from public.clients where id = v_client and is_active) then
        return jsonb_build_object('ok', false, 'error', 'invalid_client');
    end if;
    begin
        update public.tasks
           set title = coalesce(nullif(btrim(p_data->>'title'), ''), title),
               task_text = coalesce(nullif(btrim(p_data->>'title'), ''), task_text),
               description = case when p_data ? 'description'
                                  then nullif(btrim(coalesce(p_data->>'description', '')), '') else description end,
               priority = coalesce(nullif(p_data->>'priority', ''), priority),
               due_at = v_due, client_id = v_client,
               overdue_at = case when v_due is distinct from due_at then null else overdue_at end
         where id = p_task_id;
    exception when check_violation then
        return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', sqlerrm);
    end;
    perform public.log_activity(p_task_id, 'task_updated', p_actor,
        jsonb_build_object('changes', p_data - 'id',
                           'previous', jsonb_build_object('title', v_task.title, 'priority', v_task.priority,
                                                          'due_at', v_task.due_at, 'client_id', v_task.client_id)));
    return jsonb_build_object('ok', true, 'task', public.task_json(p_task_id));
end;
$$;

-- Ids of the tasks the actor may see, filtered. p_filters keys (all optional):
--   scope: mine | assigned_by_me | team | all     client_id, assignee_id, creator_id, priority
--   status: not_started | in_progress | completed | overdue | pending | cancelled
--   date_field: created_at | due_at | start_at | completed_at   date_from, date_to (ISO, to = exclusive)
--   overdue: true      q: text (Task ID or title)
create or replace function public.web_visible_task_ids(p_actor uuid, p_filters jsonb default '{}'::jsonb)
returns setof uuid
language plpgsql
stable
set search_path = public
as $$
declare
    v_actor  public.employees;
    v_f      jsonb := coalesce(p_filters, '{}'::jsonb);
    v_scope  text := coalesce(nullif(v_f->>'scope', ''), 'all');
    v_status text := nullif(v_f->>'status', '');
    v_field  text := coalesce(nullif(v_f->>'date_field', ''), 'created_at');
    v_from   timestamptz := nullif(v_f->>'date_from', '')::timestamptz;
    v_to     timestamptz := nullif(v_f->>'date_to', '')::timestamptz;
    v_q      text := nullif(btrim(coalesce(v_f->>'q', '')), '');
    v_subs   uuid[];
begin
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_actor.id is null then
        return;
    end if;
    if v_field not in ('created_at', 'due_at', 'start_at', 'completed_at') then
        v_field := 'created_at';
    end if;
    v_subs := coalesce(array(select public.subordinate_ids(v_actor.id)), '{}');

    return query
    select t.id from public.tasks t
    where (v_actor.role = 'admin' or t.assigned_to = v_actor.id or t.assigned_by = v_actor.id
           or t.assigned_to = any(v_subs))
      and (v_scope <> 'mine' or t.assigned_to = v_actor.id)
      and (v_scope <> 'assigned_by_me' or t.assigned_by = v_actor.id)
      and (v_scope <> 'team' or t.assigned_to = any(v_subs))
      and (nullif(v_f->>'client_id', '') is null or t.client_id = (v_f->>'client_id')::uuid)
      and (nullif(v_f->>'assignee_id', '') is null or t.assigned_to = (v_f->>'assignee_id')::uuid)
      and (nullif(v_f->>'creator_id', '') is null or t.assigned_by = (v_f->>'creator_id')::uuid)
      and (nullif(v_f->>'priority', '') is null or t.priority = v_f->>'priority')
      and (v_status is null
           or (v_status = 'pending' and t.status = 'pending')
           or (v_status in ('completed', 'cancelled') and t.status = v_status)
           or (v_status in ('not_started', 'in_progress', 'overdue')
               and public.task_display_status(t.status, t.progress, t.due_at) = v_status))
      and (coalesce((v_f->>'overdue')::boolean, false) = false
           or (t.status = 'pending' and t.due_at < now()))
      and (v_q is null or t.short_ref ilike '%' || v_q || '%' or t.title ilike '%' || v_q || '%')
      and (v_from is null or (case v_field when 'due_at' then t.due_at when 'start_at' then t.start_at
                                           when 'completed_at' then t.completed_at else t.created_at end) >= v_from)
      and (v_to is null or (case v_field when 'due_at' then t.due_at when 'start_at' then t.start_at
                                         when 'completed_at' then t.completed_at else t.created_at end) < v_to);
end;
$$;

-- One page of the task table. Extra filter key: sort = created_desc | due_asc | due_desc | priority.
create or replace function public.web_list_tasks(p_actor uuid, p_filters jsonb default '{}'::jsonb,
                                                 p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_sort   text := coalesce(nullif(coalesce(p_filters, '{}'::jsonb)->>'sort', ''), 'created_desc');
    v_ids    uuid[];
    v_page   uuid[];
    v_rows   jsonb;
begin
    v_ids := coalesce(array(select public.web_visible_task_ids(p_actor, p_filters)), '{}');
    v_page := array(
        select t.id from public.tasks t where t.id = any(v_ids)
        order by
           case when v_sort = 'due_asc' then t.due_at end asc nulls last,
           case when v_sort = 'due_desc' then t.due_at end desc nulls last,
           case when v_sort = 'priority' then
                case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end end asc,
           t.created_at desc, t.id
        limit greatest(1, least(coalesce(p_limit, 50), 500)) offset greatest(coalesce(p_offset, 0), 0));

    select coalesce(jsonb_agg(public.task_row_json(t, p_actor) order by array_position(v_page, t.id)), '[]'::jsonb)
      into v_rows from public.tasks t where t.id = any(v_page);

    return jsonb_build_object('total', cardinality(v_ids), 'rows', v_rows);
end;
$$;

create or replace function public.web_get_task(p_actor uuid, p_task_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when not public.can_view_task(p_actor, p_task_id) then null else
        jsonb_build_object(
            'task', public.task_json(p_task_id) || jsonb_build_object(
                        'client', (select public.client_json(t.client_id) from public.tasks t where t.id = p_task_id),
                        'can_manage', (select t.status = 'pending' from public.tasks t where t.id = p_task_id)
                                      and public.can_manage_task(p_actor, p_task_id),
                        'can_edit', (select t.status = 'pending' and (t.assigned_by = p_actor or a.role = 'admin')
                                       from public.tasks t, public.employees a
                                      where t.id = p_task_id and a.id = p_actor)),
            'notifications', (
                select coalesce(jsonb_agg(jsonb_build_object(
                    'id', n.id, 'kind', n.kind, 'status', n.status, 'channel', n.channel,
                    'recipient', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = n.recipient_id),
                    'recipient_number', n.recipient_number, 'attempt_count', n.attempt_count,
                    'last_error', n.last_error, 'wa_message_id', n.wa_message_id, 'created_at', n.created_at,
                    'sent_at', n.sent_at, 'delivered_at', n.delivered_at, 'read_at', n.read_at,
                    'failed_at', n.failed_at, 'next_attempt_at', n.next_attempt_at)
                    order by n.created_at, case n.kind when 'assignment' then 0 when 'reminder_1' then 1
                        when 'reminder_2' then 2 when 'reminder_3' then 3 when 'escalation' then 4 else 5 end), '[]'::jsonb)
                from public.task_notifications n where n.task_id = p_task_id),
            'activity', (
                select coalesce(jsonb_agg(jsonb_build_object(
                    'id', l.id, 'action', l.action, 'metadata', l.metadata, 'created_at', l.created_at,
                    'actor', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = l.actor_id))
                    order by l.created_at, l.id), '[]'::jsonb)
                from public.task_activity_logs l where l.task_id = p_task_id),
            'messages', (
                select coalesce(jsonb_agg(jsonb_build_object(
                    'id', m.id, 'direction', m.direction, 'type', m.type, 'body', m.body,
                    'wa_message_id', m.wa_message_id, 'at', m.received_at)
                    order by m.received_at), '[]'::jsonb)
                from public.whatsapp_messages m where m.related_task_id = p_task_id))
    end;
$$;

-- ================================================================ web: dashboard and reports
-- KPI counts over the tasks the actor can see. Total = Completed + Pending + Cancelled;
-- Pending = Not Started + In Progress; Overdue is the part of Pending that is past its due time.
create or replace function public.web_dashboard(p_actor uuid, p_filters jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_ids   uuid[];
    v_out   jsonb;
begin
    v_ids := coalesce(array(select public.web_visible_task_ids(p_actor, p_filters)), '{}');

    select jsonb_build_object(
        'total',        count(*),
        'not_started',  count(*) filter (where t.status = 'pending' and t.progress = 'not_started'),
        'in_progress',  count(*) filter (where t.status = 'pending' and t.progress = 'in_progress'),
        'completed',    count(*) filter (where t.status = 'completed'),
        'pending',      count(*) filter (where t.status = 'pending'),
        'overdue',      count(*) filter (where t.status = 'pending' and t.due_at < now()),
        'cancelled',    count(*) filter (where t.status = 'cancelled'),
        'completed_late', count(*) filter (where t.status = 'completed' and t.completed_at > t.due_at),
        'due_today',    count(*) filter (where t.status = 'pending'
                            and (t.due_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date))
      into v_out
      from public.tasks t where t.id = any(v_ids);

    return v_out || jsonb_build_object(
        'reminders_sent', (select count(*) from public.task_notifications n
                            where n.task_id = any(v_ids) and n.kind like 'reminder_%'
                              and n.status in ('sent', 'delivered', 'read')),
        'escalations_sent', (select count(*) from public.task_notifications n
                              where n.task_id = any(v_ids) and n.kind = 'escalation'
                                and n.status in ('sent', 'delivered', 'read')),
        'notifications_failed', (select count(*) from public.task_notifications n
                                  where n.task_id = any(v_ids) and n.status = 'failed'));
end;
$$;

-- Reports. p_group: client | employee | manager | team_leader | creator | day | week | month.
-- Uses the same filters as web_list_tasks (date range etc.). Manager / TL rows count every task of
-- that person and everyone below them.
create or replace function public.web_report(p_actor uuid, p_group text, p_filters jsonb default '{}'::jsonb,
                                             p_tz text default 'Asia/Kolkata')
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_ids  uuid[];
    v_rows jsonb;
begin
    v_ids := coalesce(array(select public.web_visible_task_ids(p_actor, p_filters)), '{}');

    with base as (
        select t.*,
               (select count(*) from public.task_notifications n where n.task_id = t.id
                  and n.kind like 'reminder_%' and n.status in ('sent', 'delivered', 'read')) as rem_sent,
               (select count(*) from public.task_notifications n where n.task_id = t.id
                  and n.kind = 'escalation' and n.status in ('sent', 'delivered', 'read')) as esc_sent
        from public.tasks t where t.id = any(v_ids)
    ),
    keyed as (
        select b.*, k.key, k.label from base b
        cross join lateral (
            select * from (
                select (b.client_id)::text as key, coalesce((select name from public.clients c where c.id = b.client_id), 'No client') as label
                 where p_group = 'client'
                union all
                select b.assigned_to::text, (select name from public.employees e where e.id = b.assigned_to)
                 where p_group = 'employee'
                union all
                select b.assigned_by::text, (select name from public.employees e where e.id = b.assigned_by)
                 where p_group = 'creator'
                union all
                select m.id::text, m.name from public.employees m
                 where p_group in ('manager', 'team_leader')
                   and m.role = case p_group when 'manager' then 'manager' else 'team_leader' end
                   and (m.id = b.assigned_to or public.is_subordinate(m.id, b.assigned_to))
                union all
                select to_char(date_trunc(case p_group when 'day' then 'day' when 'week' then 'week' else 'month' end,
                                          b.created_at at time zone p_tz), 'YYYY-MM-DD'),
                       to_char(date_trunc(case p_group when 'day' then 'day' when 'week' then 'week' else 'month' end,
                                          b.created_at at time zone p_tz),
                               case p_group when 'month' then 'Mon YYYY' when 'week' then '"Week of" DD Mon YYYY'
                                            else 'DD Mon YYYY' end)
                 where p_group in ('day', 'week', 'month')
            ) x
        ) k(key, label)
    )
    select coalesce(jsonb_agg(r order by r->>'sort_key'), '[]'::jsonb) into v_rows from (
        select jsonb_build_object(
            'key', key, 'label', label,
            'sort_key', case when p_group in ('day', 'week', 'month') then key else lower(coalesce(label, '')) end,
            'total', count(*),
            'completed', count(*) filter (where status = 'completed'),
            'pending', count(*) filter (where status = 'pending'),
            'not_started', count(*) filter (where status = 'pending' and progress = 'not_started'),
            'in_progress', count(*) filter (where status = 'pending' and progress = 'in_progress'),
            'overdue', count(*) filter (where status = 'pending' and due_at < now()),
            'cancelled', count(*) filter (where status = 'cancelled'),
            'completed_on_time', count(*) filter (where status = 'completed' and (due_at is null or completed_at <= due_at)),
            'completed_late', count(*) filter (where status = 'completed' and completed_at > due_at),
            'reminders_sent', coalesce(sum(rem_sent), 0),
            'escalations_sent', coalesce(sum(esc_sent), 0),
            'tasks_with_escalation', count(*) filter (where esc_sent > 0),
            'avg_completion_hours', round((avg(extract(epoch from (completed_at - greatest(start_at, created_at))) / 3600.0)
                                           filter (where status = 'completed'))::numeric, 1),
            'completion_rate', case when count(*) filter (where status <> 'cancelled') = 0 then null else
                round(100.0 * count(*) filter (where status = 'completed')
                      / count(*) filter (where status <> 'cancelled'), 1) end) as r
        from keyed group by key, label
    ) s;
    return v_rows;
end;
$$;

-- Reminder and escalation log (the monitoring page). p_filters: kind (reminder|escalation|assignment|all),
-- status, date_from, date_to, task_id.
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
               or (v_kind = 'assignment' and n.kind = 'assignment'))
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
                'read_at', v.read_at, 'failed_at', v.failed_at,
                'recipient', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = v.recipient_id),
                'task', (select jsonb_build_object('id', t.id, 'short_ref', t.short_ref, 'title', t.title)
                           from public.tasks t where t.id = v.task_id)) as j
            from vis v order by v.created_at desc
            limit greatest(1, least(coalesce(p_limit, 100), 500)) offset greatest(coalesce(p_offset, 0), 0)) x;

    return jsonb_build_object('total', coalesce(v_total, 0), 'rows', v_rows);
end;
$$;

create or replace function public.web_settings()
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from public.app_settings;
$$;

-- ================================================================ security
-- Backend (service_role) does all writes. Logged-in users (authenticated) get READ-ONLY access
-- limited by row-level security to what their role and reporting line allow. anon gets nothing.
alter table public.clients enable row level security;

create or replace function public.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
    select id from public.employees where auth_user_id = auth.uid() and is_active;
$$;

create or replace function public.rls_can_view_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select public.can_view_task(public.current_employee_id(), p_task_id);
$$;

create or replace function public.rls_can_view_employee(p_emp uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.employees a
                    where a.id = public.current_employee_id()
                      and (a.role = 'admin' or a.id = p_emp or public.is_subordinate(a.id, p_emp)));
$$;

create or replace function public.rls_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from public.employees where id = public.current_employee_id() and role = 'admin');
$$;

drop policy if exists employees_read on public.employees;
create policy employees_read on public.employees for select to authenticated
    using (public.rls_can_view_employee(id));

drop policy if exists tasks_read on public.tasks;
create policy tasks_read on public.tasks for select to authenticated
    using (public.rls_can_view_task(id));

drop policy if exists clients_read on public.clients;
create policy clients_read on public.clients for select to authenticated
    using (public.current_employee_id() is not null and (is_active or public.rls_is_admin()));

drop policy if exists task_notifications_read on public.task_notifications;
create policy task_notifications_read on public.task_notifications for select to authenticated
    using (public.rls_can_view_task(task_id));

drop policy if exists task_activity_read on public.task_activity_logs;
create policy task_activity_read on public.task_activity_logs for select to authenticated
    using (task_id is not null and public.rls_can_view_task(task_id));

revoke all on public.clients from anon, authenticated;
grant all on public.clients to service_role;
grant select on public.employees, public.tasks, public.clients, public.task_notifications,
                public.task_activity_logs to authenticated;
-- whatsapp_messages, app_settings and authorized_groups stay backend-only.

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
