-- vault_secrets.sql
-- Run in the Supabase SQL Editor (NOT committed with real values; edit, run, then close without saving).
-- Stores the backend URL and the cron secret encrypted in Supabase Vault. Re-runnable (updates if present).
-- APP_BASE_URL: your Render URL, no trailing slash, e.g. https://whatsapp-task-bot.onrender.com
-- CRON_SECRET: the same value as CRON_SECRET in Render's environment variables.

do $$
declare
    v_url     text := 'https://REPLACE-ME.onrender.com';
    v_secret  text := 'REPLACE-WITH-CRON-SECRET';
    v_id      uuid;
begin
    select id into v_id from vault.secrets where name = 'app_base_url';
    if v_id is null then
        perform vault.create_secret(v_url, 'app_base_url', 'Backend base URL for pg_cron');
    else
        perform vault.update_secret(v_id, v_url);
    end if;

    select id into v_id from vault.secrets where name = 'cron_secret';
    if v_id is null then
        perform vault.create_secret(v_secret, 'cron_secret', 'X-Cron-Secret for /trigger-reminders');
    else
        perform vault.update_secret(v_id, v_secret);
    end if;
end;
$$;

-- Verify (shows names only):  select name, created_at, updated_at from vault.secrets;
