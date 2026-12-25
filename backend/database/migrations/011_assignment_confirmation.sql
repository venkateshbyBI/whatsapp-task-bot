-- 011_assignment_confirmation.sql
-- When a task is created in the web app for someone else, the person who assigned it gets a
-- WhatsApp confirmation ("assigned to Ravi"). Not sent for tasks people assign to themselves.
-- Template outside the 24-hour window: task_assigned_confirmation_v1.
--
-- ADDITIVE ONLY: one wider check constraint and one new function. Safe to run more than once.
-- Run AFTER 010.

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
    ('assignment', 'assignment_confirmation', 'reminder_1', 'reminder_2', 'reminder_3', 'escalation',
     'completion_ack', 'completion_creator', 'completion_manager'));

-- Queue the confirmation for the task's assigner. Returns the notification id, or null when the
-- task is self-assigned, already confirmed, or the assigner is inactive.
create or replace function public.queue_assignment_confirmation(p_task_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_task public.tasks;
    v_id   uuid;
begin
    select * into v_task from public.tasks where id = p_task_id;
    if v_task.id is null or v_task.assigned_by is null or v_task.assigned_by = v_task.assigned_to then
        return 'null'::jsonb;
    end if;
    insert into public.task_notifications (task_id, kind, recipient_id, recipient_number)
    select v_task.id, 'assignment_confirmation', e.id, e.whatsapp_number
      from public.employees e where e.id = v_task.assigned_by and e.is_active
    on conflict on constraint task_notifications_task_kind_uq do nothing
    returning id into v_id;
    return to_jsonb(v_id);
end;
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
