-- 006_cron.sql
-- Supabase only. Calls the backend's /trigger-reminders every 5 minutes.
-- Prerequisite: run sql/vault_secrets.sql first (stores the app URL and cron secret in Supabase Vault).
-- Re-runnable: cron.schedule() with an existing job name updates that job.

select cron.schedule(
    'whatsapp-task-scheduler',
    '*/5 * * * *',
    $job$
    select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url')
               || '/trigger-reminders',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
    );
    $job$
);

-- Keep the cron history table small (free plan has 500 MB of database space).
select cron.schedule(
    'cron-history-cleanup',
    '17 3 * * *',
    $job$ delete from cron.job_run_details where end_time < now() - interval '7 days' $job$
);

-- Check:   select jobname, schedule, active from cron.job;
-- History: select status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
-- HTTP:    select status_code, content, created from net._http_response order by created desc limit 20;
-- Pause:   select cron.unschedule('whatsapp-task-scheduler');
