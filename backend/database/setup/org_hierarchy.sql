-- Foresight Consulting organization (Dec 2026). Run AFTER migration 012, in Supabase → SQL Editor.
-- Matches people by first name; it changes only team, reporting line and designation, never roles or logins.
--
--            [ Sachin & Khizar ]  (CEOs / Admins)          team: management
--               /                         \
--      SALES TEAM                      OPERATIONS TEAM
--        Karan (Manager)                 Mukesh (Manager)
--          |                              /          \
--     Users (to be added)          Subathra (TL)   Venkatesh (TL)
--
-- Venkatesh keeps the Admin role (full app access) and is shown as "Team Leader" reporting to Mukesh.
-- To make him a plain Team Leader instead, also run:
--   update public.employees set role = 'team_leader' where lower(name) like 'venkatesh%';

begin;

update public.employees set team = 'management', designation = coalesce(nullif(designation, ''), 'CEO'), team_leader_id = null
 where lower(name) like 'sachin%' or lower(name) like 'khizar%';

update public.employees set team = 'sales', designation = 'Manager',
       team_leader_id = (select id from public.employees where lower(name) like 'khizar%' limit 1)
 where lower(name) like 'karan%';

update public.employees set team = 'operations', designation = 'Manager',
       team_leader_id = (select id from public.employees where lower(name) like 'sachin%' limit 1)
 where lower(name) like 'mukesh%';

update public.employees set team = 'operations', designation = 'Team Leader',
       team_leader_id = (select id from public.employees where lower(name) like 'mukesh%' limit 1)
 where lower(name) like 'subathra%' or lower(name) like 'venkatesh%';

-- Existing users keep their manager; they join that manager's team.
update public.employees e set team = m.team
  from public.employees m
 where e.team_leader_id = m.id and e.role = 'employee' and e.team is null and m.team in ('sales', 'operations');

commit;

-- Check the result:
select e.name, e.role, e.designation, e.team, m.name as reports_to
  from public.employees e left join public.employees m on m.id = e.team_leader_id
 where e.is_active
 order by e.team nulls last, e.role, e.name;
