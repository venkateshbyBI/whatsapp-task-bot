-- 003_functions.sql
-- All application logic that must be atomic lives here and is called through Supabase RPC.
-- Every function returns jsonb so the Python client gets plain dicts/lists.
-- Re-runnable (create or replace).

-- ================================================================ JSON helpers
create or replace function public.employee_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when e.id is null then null else jsonb_build_object(
        'id', e.id, 'name', e.name, 'whatsapp_number', e.whatsapp_number, 'role', e.role,
        'team_leader_id', e.team_leader_id, 'is_active', e.is_active,
        'last_inbound_at', e.last_inbound_at) end
    from (select p_id as pid) x left join public.employees e on e.id = x.pid;
$$;

create or replace function public.task_json(p_task_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'short_ref', t.short_ref, 'task_text', t.task_text, 'status', t.status,
        'reminder_count', t.reminder_count, 'escalation_sent_at', t.escalation_sent_at,
        'completed_at', t.completed_at, 'completed_by', t.completed_by,
        'source_message_id', t.source_message_id, 'channel', t.channel, 'group_id', t.group_id,
        'created_at', t.created_at,
        'assignee', public.employee_json(t.assigned_to),
        'assigner', public.employee_json(t.assigned_by)) end
    from (select p_task_id as tid) x left join public.tasks t on t.id = x.tid;
$$;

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
        'recipient', public.employee_json(n.recipient_id),
        'task', public.task_json(n.task_id))
    from public.task_notifications n where n.id = p_notification_id;
$$;

-- ================================================================ activity log
create or replace function public.log_activity(
    p_task_id uuid, p_action text, p_actor_id uuid default null, p_metadata jsonb default '{}'::jsonb)
returns jsonb
language sql
set search_path = public
as $$
    insert into public.task_activity_logs (task_id, action, actor_id, metadata)
    values (p_task_id, p_action, p_actor_id, coalesce(p_metadata, '{}'::jsonb))
    returning jsonb_build_object('id', id);
$$;

-- ================================================================ directory
create or replace function public.get_directory()
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.employee_json(e.id) order by e.name), '[]'::jsonb)
    from public.employees e where e.is_active;
$$;

-- ================================================================ inbound messages
-- Stores an inbound message once (dedupe on wa_message_id) and refreshes the sender's 24h window.
create or replace function public.record_inbound_message(
    p_wa_message_id text, p_from text, p_to text, p_type text, p_body text,
    p_raw jsonb, p_received_at timestamptz default now())
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id      uuid;
    v_sender  uuid;
begin
    select id into v_sender from public.employees where whatsapp_number = p_from;

    insert into public.whatsapp_messages
        (wa_message_id, direction, from_number, to_number, type, body, raw_payload, sender_id, received_at)
    values (p_wa_message_id, 'inbound', p_from, p_to, p_type, p_body, p_raw, v_sender,
            coalesce(p_received_at, now()))
    on conflict (wa_message_id) do nothing
    returning id into v_id;

    if v_id is null then
        return jsonb_build_object('is_new', false);
    end if;

    if v_sender is not null then
        update public.employees
           set last_inbound_at = greatest(coalesce(last_inbound_at, '-infinity'), coalesce(p_received_at, now()))
         where id = v_sender;
    end if;

    return jsonb_build_object('is_new', true, 'id', v_id, 'sender', public.employee_json(v_sender));
end;
$$;

create or replace function public.mark_message_processed(
    p_id uuid, p_status text, p_error text default null, p_task_id uuid default null)
returns jsonb
language sql
set search_path = public
as $$
    update public.whatsapp_messages
       set processed_status = p_status, error = p_error,
           related_task_id = coalesce(p_task_id, related_task_id)
     where id = p_id
    returning jsonb_build_object('id', id, 'processed_status', processed_status);
$$;

-- ================================================================ task creation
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
    if v_assigner.id is null or v_assigner.role not in ('team_leader', 'admin') then
        return jsonb_build_object('created', false, 'error', 'unauthorized_assigner');
    end if;

    select * into v_assignee from public.employees where id = p_assigned_to and is_active;
    if v_assignee.id is null then
        return jsonb_build_object('created', false, 'error', 'unknown_assignee');
    end if;

    if p_task_text is null or length(btrim(p_task_text)) = 0 then
        return jsonb_build_object('created', false, 'error', 'empty_task');
    end if;

    insert into public.tasks (task_text, assigned_to, assigned_by, source_message_id, channel, group_id)
    values (btrim(p_task_text), p_assigned_to, p_assigned_by, p_source_message_id,
            coalesce(p_channel, 'direct'), p_group_id)
    on conflict on constraint tasks_source_assignee_uq do nothing
    returning id into v_task_id;

    if v_task_id is null then
        -- duplicate webhook delivery: return the task that already exists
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

-- ================================================================ lookups
create or replace function public.get_open_tasks(p_employee_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.task_json(t.id) order by t.created_at), '[]'::jsonb)
    from public.tasks t
    where t.assigned_to = p_employee_id and t.status = 'pending';
$$;

-- Accepts "T-0142", "t0142", "142", "#142".
create or replace function public.get_task_by_ref(p_ref text)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_digits  text := regexp_replace(coalesce(p_ref, ''), '\D', '', 'g');
    v_id      uuid;
begin
    if v_digits = '' or length(v_digits) > 12 then
        return null;
    end if;
    select id into v_id from public.tasks where short_ref = public.format_short_ref(v_digits::bigint);
    return public.task_json(v_id);
end;
$$;

-- ================================================================ completion
create or replace function public.complete_task(
    p_task_id uuid, p_actor_id uuid, p_message_id text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task      public.tasks;
    v_actor     public.employees;
    v_assignee  public.employees;
    v_ack_id    uuid;
begin
    select * into v_task from public.tasks where id = p_task_id for update;
    if v_task.id is null then
        return jsonb_build_object('result', 'not_found');
    end if;

    select * into v_actor from public.employees where id = p_actor_id and is_active;
    select * into v_assignee from public.employees where id = v_task.assigned_to;

    -- Authorization: the assignee, the assigner, the assignee's team leader, or an admin.
    if v_actor.id is null or not (
           v_actor.id = v_task.assigned_to
        or v_actor.id = v_task.assigned_by
        or v_actor.role = 'admin'
        or (v_assignee.team_leader_id is not null and v_actor.id = v_assignee.team_leader_id)) then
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

    insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
    values (v_task.id, 'completion_ack', v_actor.id, v_actor.whatsapp_number)
    on conflict on constraint task_notifications_task_kind_uq do nothing
    returning id into v_ack_id;

    perform public.log_activity(v_task.id, 'task_completed', v_actor.id,
                                jsonb_build_object('message_id', p_message_id));

    return jsonb_build_object('result', 'completed', 'task', public.task_json(v_task.id),
                              'ack_notification_id', v_ack_id);
end;
$$;

-- ================================================================ scheduler: claim
drop function if exists public.claim_due_notifications(timestamptz, integer, integer, integer, integer, integer, integer);
-- 1) Creates rows for stages that became due (age >= threshold AND stage not yet created).
--    Catch-up rule: if several reminders are overdue at once (e.g. after downtime), only the
--    latest is queued; earlier ones are recorded as 'skipped'. If escalation is due, overdue
--    reminders are skipped and only the escalation is queued.
-- 2) Cancels queued rows of tasks that are no longer pending.
-- 3) Claims due rows with FOR UPDATE SKIP LOCKED (safe with overlapping runs) and returns them.
--    Rows stuck in 'sending' past their lease (crash) are reclaimed.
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
    -- Rows whose sender crashed repeatedly: give up instead of retrying forever.
    update public.task_notifications
       set status = 'failed', failed_at = p_now, lease_until = null,
           last_error = coalesce(last_error, 'lease expired too many times')
     where status = 'sending' and lease_until < p_now and attempt_count >= p_max_attempts;

    with due as (
        select t.id, t.assigned_to, t.assigned_by,
               extract(epoch from (p_now - t.created_at)) / 60.0 as age_min
        from public.tasks t
        where t.status = 'pending'
          and t.created_at <= p_now - make_interval(mins => p_reminder_1_min)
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
    insert into public.task_notifications (task_id, kind, recipient_id, recipient_number, status, next_attempt_at)
    select s.id, s.kind,
           case when s.kind = 'escalation' then s.assigned_by else s.assigned_to end,
           e.whatsapp_number,
           case when s.kind = 'escalation' then 'queued'
                when s.ord = p.max_rem and not p.esc_due then 'queued'
                else 'skipped' end,
           p_now
    from stages s
    join per_task p on p.id = s.id
    join public.employees e on e.id = case when s.kind = 'escalation' then s.assigned_by else s.assigned_to end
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

-- Claims one specific queued notification (used to send the assignment / ack immediately).
create or replace function public.claim_notification(
    p_notification_id uuid, p_now timestamptz default now(), p_lease_seconds integer default 120)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id uuid;
begin
    update public.task_notifications
       set status = 'sending', attempt_count = attempt_count + 1,
           lease_until = p_now + make_interval(secs => p_lease_seconds)
     where id = (select id from public.task_notifications
                  where id = p_notification_id and status = 'queued'
                  for update skip locked)
    returning id into v_id;
    if v_id is null then
        return null;
    end if;
    return public.notification_json(v_id);
end;
$$;

-- Re-check immediately before sending: still ours, and the task is still pending.
create or replace function public.notification_still_valid(p_notification_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select to_jsonb(coalesce((
        select n.status = 'sending' and (n.kind = 'completion_ack' or t.status = 'pending')
        from public.task_notifications n join public.tasks t on t.id = n.task_id
        where n.id = p_notification_id), false));
$$;

-- ================================================================ scheduler: result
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
    v_task    public.tasks;
begin
    select * into v_n from public.task_notifications where id = p_notification_id for update;
    if v_n.id is null then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    select * into v_task from public.tasks where id = v_n.task_id;

    if p_success then
        update public.task_notifications
           set status = 'sent', sent_at = p_now, wa_message_id = coalesce(p_wa_message_id, wa_message_id),
               channel = p_channel, last_error = null, lease_until = null
         where id = v_n.id;

        if v_n.kind like 'reminder_%' then
            update public.tasks
               set reminder_count = greatest(reminder_count, substring(v_n.kind from '\d')::int)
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
                               'attempt', v_n.attempt_count));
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
        null, jsonb_build_object('kind', v_n.kind, 'error', left(p_error, 500), 'attempt', v_n.attempt_count));
    return jsonb_build_object('ok', false, 'status', v_status);
end;
$$;

-- ================================================================ delivery status webhooks
create or replace function public.apply_status_update(
    p_wa_message_id text, p_status text, p_timestamp timestamptz default now(), p_error text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_rank_new  int := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;
    v_rows      int;
begin
    if p_status = 'failed' then
        update public.task_notifications
           set status = 'failed', failed_at = p_timestamp, last_error = left(coalesce(p_error, 'failed'), 2000)
         where wa_message_id = p_wa_message_id;
    else
        update public.task_notifications
           set status = case when v_rank_new > (case status when 'sent' then 1 when 'delivered' then 2
                                                             when 'read' then 3 else 0 end)
                             then p_status else status end,
               delivered_at = case when p_status in ('delivered', 'read') then coalesce(delivered_at, p_timestamp)
                                   else delivered_at end,
               read_at = case when p_status = 'read' then coalesce(read_at, p_timestamp) else read_at end
         where wa_message_id = p_wa_message_id and status in ('sent', 'delivered', 'read');
    end if;
    get diagnostics v_rows = row_count;

    if v_rows > 0 and p_status = 'failed' then
        perform public.log_activity(n.task_id, 'delivery_failed', null,
            jsonb_build_object('kind', n.kind, 'error', left(p_error, 500)))
        from public.task_notifications n where n.wa_message_id = p_wa_message_id;
    end if;
    return jsonb_build_object('matched', v_rows);
end;
$$;

-- ================================================================ test-only: simulate task age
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

    update public.tasks set created_at = now() - make_interval(mins => p_minutes)
     where id = (v_task->>'id')::uuid;
    perform public.log_activity((v_task->>'id')::uuid, 'test_age_simulated', null,
                                jsonb_build_object('minutes', p_minutes));
    return jsonb_build_object('ok', true, 'task', public.task_json((v_task->>'id')::uuid));
end;
$$;
