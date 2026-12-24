# Troubleshooting

Where to look first: **Railway → service → Deployments → View logs** (app), **Supabase → `task_activity_logs` / `v_task_history`**
(what happened to a task), **`task_notifications.last_error`** (why a message failed),
**`cron.job_run_details` / `net._http_response`** (scheduler).

| Symptom | Likely cause | Fix |
|---|---|---|
| Meta “The callback URL or verify token couldn't be validated” | app still deploying, wrong URL, token mismatch | Open `/health` first; URL must end in `/webhook`; `META_VERIFY_TOKEN` identical in Railway and Meta |
| Webhook verified but nothing arrives | `messages` field not subscribed, or app not subscribed to the WABA | WhatsApp → Configuration → subscribe `messages`; `POST /<WABA_ID>/subscribed_apps` |
| Railway log “Rejected webhook: bad signature” | Wrong `META_APP_SECRET` | App settings → Basic → App secret → update Railway |
| Graph error **190** / HTTP 401 | Access token expired (temporary tokens last ~24h) or revoked | Create a permanent System User token (RUNBOOK §5) |
| Error **131030** “Recipient not in allowed list” | Test number can only message its verified recipients | Add the number in API Setup → To → Manage list (max 5) |
| “blocked: recipient not in TEST_ALLOWED_RECIPIENTS” | App safety guard in test | Add the number to `TEST_ALLOWED_RECIPIENTS` |
| Error **131047** re-engagement | Free-form outside 24h window | Automatic fallback to template; make sure templates are APPROVED |
| Error **132001** template does not exist / **132000** param count | Template not approved, wrong name/language, or edited | `cd backend; python -m scripts.templates status`; names/language must match `backend/app/messages.py` |
| Template rejected | Promotional wording or variable-heavy body | Keep wording transactional; resubmit as `_v2`, update `TEMPLATES` |
| Error **131031** Business account locked | Meta restriction (verification/policy/2FA PIN) | Check WhatsApp Manager → Account overview, business verification status; contact Meta support with WABA ID |
| Error **131026** undeliverable | Recipient not on WhatsApp / old app / blocked business | Confirm the number on WhatsApp; ask them to update the app |
| Reminders never sent | pg_cron not scheduled, Vault values wrong, Railway URL changed | `select * from cron.job;` and `net._http_response` (expect 200). 401 there = cron secret mismatch → rerun `vault_secrets.sql` |
| `net._http_response` timeouts | app restarting or slow start (>30s) | Normal once after a deploy; the next 5-minute run succeeds |
| Reminders late | Scheduler interval 5 min | Expected ≤5 min delay; change `*/5` to `* * * * *` in `006_cron.sql` for 1-minute precision (still free) |
| `/health/ready` 503 | Wrong `SUPABASE_URL`/key, project paused | Check keys; Supabase dashboard → **Restore project** if paused |
| Supabase project paused | 7 days without activity (cron stopped) | Restore it, then re-check `cron.job` |
| “Could not find the function public.xxx” | SQL file not run, or API schema cache stale | Rerun `003`–`005` (005 ends with `notify pgrst, 'reload schema'`) |
| TL message creates nothing, no reply | Sender not in `employees`, inactive, or role not team_leader/admin | Fix the row in `employees` (number digits only, with country code) |
| “I couldn't find @Name” | Name differs from `employees.name` | Use the exact name or `@9198XXXXXXXX` |
| Startup error “TEST_ALLOWED_RECIPIENTS is required” | Test env without allowlist | Set it, or `DRY_RUN=true` |
| Startup error “TIME_SCALE must be 1 in production” | Test setting copied to production | Remove `TIME_SCALE` / `DRY_RUN` from the production service |
| Railway service stopped, credit used up | Trial or plan credit exhausted | Check Railway → Usage and upgrade the plan |
