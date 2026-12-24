# Railway deployment

Railway is the only hosting platform for this project. `railway.json` (in the repo root) already sets:

| Setting | Value |
|---|---|
| Start command | `sh -c "uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}"` |
| Health check | `/health` (120 s timeout) |
| Restart policy | on failure, up to 5 retries |
| Python | 3.11 (`.python-version`) |

## First deploy

1. Push this repo to GitHub (branch `main`). Never commit `.env.test` or `.env.production`.
2. Railway → **New Project → Deploy from GitHub repo** → pick `whatsapp-task-bot`.
3. Open the service → **Variables** → add every variable from the table below. Paste secrets
   here, never in chat. The first deploy fails until the variables exist; that is expected.
4. **Settings → Networking → Generate Domain**. Your URL looks like `https://<name>.up.railway.app`.
5. Open `https://<your-domain>/health/ready` → `{"status":"ok","database":"ok"}`.
6. Meta → WhatsApp → Configuration → Webhook: Callback URL `https://<your-domain>/webhook`,
   Verify token = `META_VERIFY_TOKEN`, then **Verify and save** and subscribe to **messages**.
7. Supabase: run `backend/database/migrations/007_groups_and_recovery.sql` once (after 002–006), then set the vault URL to
   the Railway URL (`backend/database/setup/vault_secrets.sql`) so the 5-minute timer calls Railway.

Railway redeploys automatically on every push to `main`.

## Variables

| Variable | Required | Notes |
|---|---|---|
| `APP_ENV` | yes | `test` or `production` |
| `WHATSAPP_ACCESS_TOKEN` | yes | Use a permanent System User token in production |
| `WHATSAPP_PHONE_NUMBER_ID` | yes | |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | no | |
| `META_APP_SECRET` | yes | Checks webhook signatures |
| `META_VERIFY_TOKEN` | yes | Same value as in Meta's webhook form |
| `GRAPH_API_VERSION` | no | default `v24.0` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | yes | Service key is server-only |
| `CRON_SECRET` | yes | at least 24 characters; same value in the Supabase vault |
| `ADMIN_TOKEN` | test only | leave empty in production |
| `TEST_ALLOWED_RECIPIENTS`, `DRY_RUN`, `TIME_SCALE` | test only | refused in production |
| `TEMPLATE_MODE` | no | `never` until Meta approves the templates, then `auto` |
| `GROUPS_ENABLED` | no | `true` only for an Official Business Account; see Groups below |
| `REMINDER_1/2/3_MINUTES`, `ESCALATION_MINUTES` | no | 60 / 120 / 180 / 240 |
| `RECOVERY_MIN_AGE_SECONDS`, `RECOVERY_BATCH_SIZE` | no | 300 / 20 |
| `DEFAULT_COUNTRY_CODE`, `TIMEZONE`, `LOG_LEVEL` | no | 91, Asia/Kolkata, INFO |

`PORT` is set by Railway.

## Reliability

- The scheduler is Supabase pg_cron calling `POST /trigger-reminders` every 5 minutes. It is stored
  in the database, so restarts and redeploys never lose it.
- Reminder stages are unique per task in the database, so a stage is sent at most once. Overlapping
  runs cannot double-send.
- If Railway restarts after a webhook was saved but before it was processed, the next 5-minute run
  re-processes it.

## Checks after a deploy

- `/health` → ok · `/health/ready` → database ok
- Supabase: `select status_code, content from net._http_response order by created desc limit 5;` → 200
- Railway → Deployments → View logs: `Started in APP_ENV=...`
