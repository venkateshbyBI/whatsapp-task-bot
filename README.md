# WhatsApp Task Assignment, Reminder & Escalation Bot

Foresight Consulting Pvt Ltd · Meta WhatsApp Cloud API · Python FastAPI · Supabase Postgres · Railway

A Team Leader assigns a task on WhatsApp → the employee is notified instantly → reminders at
+1h, +2h, +3h → escalation to the Team Leader at +4h → the employee replies **Done** and
everything stops. Fully automatic, idempotent and restart-safe.

```
TL: TASK @Ravi Create beta report
Bot → Ravi: Hi Ravi, a new task has been assigned by Arun. Task: Create beta report. Ref: T-0001 …
Bot → Ravi (+1h, +2h): Reminder 1/2: Your task is still pending …
Bot → Ravi (+3h): Final reminder …
Bot → Arun (+4h): Task Escalation Alert! …
Ravi: Done   →   Bot: Task completed successfully. Thank you!
```

## Project layout

```
app/
  main.py        FastAPI routes: /webhook, /trigger-reminders, /health, /admin/* (test only)
  config.py      settings, APP_ENV=test|production, production guards
  db.py          all database calls (Postgres functions via Supabase RPC)
  whatsapp.py    Meta Graph API client + webhook signature check
  parser.py      "@Ravi task", "Done", "Done T-0001", list replies (1:1 and group parsers)
  messages.py    every message text + the 4 WhatsApp template definitions
  tasks.py       inbound pipeline: dedupe → identify → create task / complete task
  notifier.py    send one notification: re-check → template or free-form → record → retry
  scheduler.py   the 5-minute run: claim due stages, deliver
  timeutil.py    UTC storage, IST display
sql/             001–007 migrations (007 = authorized groups + message recovery), seed_test.sql, seed_production.sql, vault_secrets.sql
tests/           unit tests + full workflow tests against real Postgres (Meta mocked)
templates/       whatsapp_templates.json (submit to Meta)
postman/         collection: webhook (auto-signed), scheduler, admin tools
scripts/         templates.py (export/submit/status), send_test_webhook.py
docs/            RAILWAY, PHASE1, ARCHITECTURE, RUNBOOK, TESTING, MESSAGES, PRODUCTION_MIGRATION, TROUBLESHOOTING
railway.json    Railway start command, health check, restart policy
main.py          shim so `uvicorn main:app` also works
```

## Quick start (local)

```powershell
.venv\Scripts\activate
pip install -r requirements-dev.txt
copy .env.test.example .env.test     # fill in values (never commit this file)
uvicorn app.main:app --reload        # http://127.0.0.1:8000/docs
pytest tests/test_unit.py
```

Full setup and deployment: **[docs/RUNBOOK.md](docs/RUNBOOK.md)**.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | — | liveness (Railway health check) |
| GET | `/health/ready` | — | database connectivity |
| GET | `/webhook` | verify token | Meta webhook verification |
| POST | `/webhook` | `X-Hub-Signature-256` | Meta events (messages + delivery statuses) |
| POST | `/trigger-reminders` | `X-Cron-Secret` | called by Supabase pg_cron every 5 min |
| POST | `/admin/simulate-age` | `X-Admin-Token`, test only | make a task look N minutes old |
| POST | `/admin/run-scheduler` | `X-Admin-Token`, test only | run reminders now |
| GET | `/admin/pending` | `X-Admin-Token`, test only | pending tasks with IST times |
| POST | `/admin/inbound-text` | `X-Admin-Token`, test only | process a message without a phone |

## Safety built in

- Webhook signatures verified; Meta gets 200 immediately, processing happens in the background.
- Duplicate webhooks never create duplicate tasks or messages (unique message ids, `UNIQUE(task_id, kind)`).
- Reminders are claimed with `FOR UPDATE SKIP LOCKED`; task status is re-checked right before every send.
- Failed sends retry with exponential backoff, then are marked failed without blocking later stages.
- Only team leaders/admins create tasks; only the assignee, assigner, assignee's team leader or an admin can close one.
- Secrets only in environment variables; RLS on every table, service key only on the server.
- Test mode can only message `TEST_ALLOWED_RECIPIENTS`; time acceleration and simulation are refused in production (app and database).
