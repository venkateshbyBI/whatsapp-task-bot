-- 001_extensions.sql
-- Supabase only. Enables the scheduler (pg_cron) and outbound HTTP from Postgres (pg_net).
-- Re-runnable.
create extension if not exists pg_cron;
create extension if not exists pg_net;
