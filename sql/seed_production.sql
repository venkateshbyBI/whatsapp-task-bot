-- seed_production.sql
-- PRODUCTION project only. Marks the database as 'production' (simulate-age is then refused by the
-- database itself, in addition to the backend guard) and adds your real team.
-- Edit the names/numbers, run once, add more people later with the same pattern. Re-runnable.

insert into public.app_settings (key, value) values ('environment', 'production')
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Team leaders / admins first
insert into public.employees (name, whatsapp_number, role) values
    ('Arun', '91XXXXXXXXXX', 'team_leader')
on conflict (whatsapp_number) do update
    set name = excluded.name, role = excluded.role, is_active = true;

-- Employees, linked to their team leader (used for "who may close this task")
insert into public.employees (name, whatsapp_number, role, team_leader_id)
select v.name, v.number, 'employee', (select id from public.employees where whatsapp_number = '91XXXXXXXXXX')
from (values ('Ravi', '91YYYYYYYYYY')) as v(name, number)
on conflict (whatsapp_number) do update
    set name = excluded.name, team_leader_id = excluded.team_leader_id, is_active = true;

-- Deactivate someone who left (keeps their task history):
-- update public.employees set is_active = false where whatsapp_number = '91YYYYYYYYYY';
