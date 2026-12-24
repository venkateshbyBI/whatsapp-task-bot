-- seed_test.sql
-- TEST project only. Marks the database as 'test' (enables simulate-age) and creates sample people.
-- Replace the numbers with the WhatsApp numbers you added as test recipients in Meta
-- (digits only, with country code, no '+'). The Meta test number can message at most 5 recipients.
-- Re-runnable.

insert into public.app_settings (key, value) values ('environment', 'test')
on conflict (key) do update set value = excluded.value, updated_at = now();

insert into public.employees (name, whatsapp_number, role) values
    ('Arun',   '919800000001', 'team_leader'),
    ('Admin',  '919800000002', 'admin')
on conflict (whatsapp_number) do update
    set name = excluded.name, role = excluded.role, is_active = true;

insert into public.employees (name, whatsapp_number, role, team_leader_id)
select v.name, v.number, 'employee', (select id from public.employees where whatsapp_number = '919800000001')
from (values ('Ravi', '919800000003'), ('Priya', '919800000004'), ('Karthik', '919800000005'))
     as v(name, number)
on conflict (whatsapp_number) do update
    set name = excluded.name, role = excluded.role, team_leader_id = excluded.team_leader_id, is_active = true;

-- Check: select name, whatsapp_number, role from public.employees order by role, name;
