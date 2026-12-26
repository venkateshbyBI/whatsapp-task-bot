-- 013: reminders start after the deadline; self-assigned tasks escalate to the person themselves.
--
-- Rules (Dec 26 2026 brief):
--   * Reminder 1 / 2 / 3 at 1 h / 2 h / 3 h AFTER the task's deadline (due time), escalation at 4 h.
--     Tasks without a deadline (old WhatsApp-created ones) count from the start time, as before.
--   * A -> B: escalation to A (the creator).  A -> A: escalation to A (self-escalation message).
--     Only if the creator is no longer active does it go up the assignee's reporting line.
--   * Completed, cancelled (and In Progress, from 012) stop everything still queued.
--   * One row per task per stage, so each stage (and the escalation) is sent only once.
-- Safe to re-run. Run after 012.

-- When the 1-hour reminder clock starts: the deadline, or the start time if there is no deadline.
create or replace function public.reminder_base(t public.tasks)
returns timestamptz
language sql
immutable
set search_path = public
as $$
    select coalesce(t.due_at, greatest(t.start_at, t.created_at));
$$;

create or replace function public.escalation_recipient(p_task_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
    with recursive t as (
        select tk.assigned_to, tk.assigned_by from public.tasks tk where tk.id = p_task_id
    ),
    creator as (            -- A -> B and A -> A both escalate to the creator, if still active
        select e.id from t join public.employees e on e.id = coalesce(t.assigned_by, t.assigned_to)
         where e.is_active
    ),
    chain(id, depth) as (   -- creator left the company: next active person above the assignee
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
               extract(epoch from (p_now - public.reminder_base(t))) / 60.0 as age_min
        from public.tasks t
        where t.status = 'pending' and t.progress = 'not_started'
          and public.reminder_base(t) <= p_now - make_interval(mins => p_reminder_1_min)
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


revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
