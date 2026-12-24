-- setup_foresight_team.sql
-- ONE-TIME data setup for Foresight Consulting, run AFTER 008_task_management.sql.
-- Sets roles and reporting lines for the people already in the employees table (matched by WhatsApp
-- number), and the login email of the FIRST Admin. Everything else (more people, emails, logins,
-- clients) is then managed in the web app by an Admin. Re-runnable.
--
-- 1) Replace REPLACE_WITH_EMAIL with the real login emails (keep the quotes). At least ONE Admin needs an
--    email now; anything left as REPLACE_WITH_EMAIL or null is skipped and can be added later in the app.
-- 2) Run in Supabase -> SQL Editor.
-- 3) Supabase -> Authentication -> Users -> "Add user" -> "Create new user" with the FIRST Admin's email
--    and a password (tick "Auto Confirm User"). That person can now sign in and create everyone else's
--    login from Employees -> "Create login".

with team(number, role, reports_to_number, designation, email) as (values
    ('917904145341', 'admin',       null,           'CEO',         'REPLACE_WITH_EMAIL'),
    ('917358790580', 'admin',       null,           'CEO',         'REPLACE_WITH_EMAIL'),
    ('918489634443', 'manager',     '917904145341', 'Manager',     null),
    ('918778258196', 'manager',     '917358790580', 'Manager',     null),
    ('919959380975', 'team_leader', '918489634443', 'Team Leader', null),
    ('916385216229', 'team_leader', '918778258196', 'Team Leader', null),
    ('919150985070', 'employee',    '919959380975', null,          null)
)
update public.employees e
   set role = t.role,
       designation = coalesce(t.designation, e.designation),
       email = case when t.email is null or t.email like 'REPLACE%' then e.email else lower(btrim(t.email)) end,
       team_leader_id = (select m.id from public.employees m where m.whatsapp_number = t.reports_to_number)
  from team t
 where e.whatsapp_number = t.number;

-- A client for internal / personal work (every task needs a client).
insert into public.clients (name, notes)
values ('Foresight Consulting (Internal)', 'Internal work and personal tasks')
on conflict ((lower(btrim(name)))) do nothing;

-- Check:
select e.name, e.role, m.name as reports_to, e.email, e.whatsapp_number
  from public.employees e left join public.employees m on m.id = e.team_leader_id
 order by case e.role when 'admin' then 0 when 'manager' then 1 when 'team_leader' then 2 else 3 end, e.name;
