-- 005_security.sql
-- Row Level Security on every table with NO policies: the public (anon) and logged-in
-- (authenticated) API roles can read/write nothing. Only the backend, using the
-- service-role/secret key, has access (it bypasses RLS by design).
-- Functions are executable by service_role only.
-- Re-runnable.

alter table public.app_settings        enable row level security;
alter table public.employees           enable row level security;
alter table public.tasks               enable row level security;
alter table public.task_notifications  enable row level security;
alter table public.whatsapp_messages   enable row level security;
alter table public.task_activity_logs  enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant usage on schema public to service_role;
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Tables/functions created later by the postgres role follow the same rules.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Make the Supabase API (PostgREST) see new functions immediately.
notify pgrst, 'reload schema';
