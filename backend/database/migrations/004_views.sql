-- 004_views.sql
-- Human-friendly views. Times are shown in Asia/Kolkata (IST); stored values stay UTC.
-- Re-runnable.

create or replace view public.v_pending_tasks
with (security_invoker = true) as
select
    t.short_ref,
    t.task_text,
    a.name                                                     as assigned_to_name,
    a.whatsapp_number                                          as assigned_to_number,
    b.name                                                     as assigned_by_name,
    t.status,
    t.reminder_count,
    t.escalation_sent_at is not null                           as escalation_sent,
    t.created_at                                               as created_at_utc,
    to_char(t.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM') as created_at_ist,
    floor(extract(epoch from (now() - t.created_at)) / 60)::int as age_minutes,
    case
        when t.escalation_sent_at is not null then 'escalated'
        when t.reminder_count = 3 then 'escalation at 4h'
        when t.reminder_count = 2 then 'final reminder at 3h'
        when t.reminder_count = 1 then 'reminder 2 at 2h'
        else 'reminder 1 at 1h'
    end                                                        as next_stage
from public.tasks t
join public.employees a on a.id = t.assigned_to
join public.employees b on b.id = t.assigned_by
where t.status = 'pending';

create or replace view public.v_task_history
with (security_invoker = true) as
select
    t.short_ref,
    l.action,
    e.name                                                     as actor_name,
    l.metadata,
    to_char(l.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI:SS AM') as at_ist,
    l.created_at                                               as at_utc
from public.task_activity_logs l
left join public.tasks t on t.id = l.task_id
left join public.employees e on e.id = l.actor_id;

create or replace function public.get_pending_overview()
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(v) order by v.created_at_utc), '[]'::jsonb)
    from public.v_pending_tasks v;
$$;
