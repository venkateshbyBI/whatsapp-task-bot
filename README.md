# WhatsApp Task Assignment, Reminder & Escalation Bot

Foresight Consulting Pvt Ltd · Meta WhatsApp Cloud API · Python FastAPI · Supabase Postgres · Railway

Tasks are created in the **Foresight Consulting Task Manager** web app (Admin, Manager, Team Leader,
User). The assignee is notified on WhatsApp instantly → reminders at start +1h, +2h, +3h → escalation
to the task creator at +4h → the assignee marks it completed (in the app, or by replying **Done** on
WhatsApp) and everything stops. Fully automatic, idempotent and restart-safe.

**Web app setup, roles and API: [docs/WEB_APP.md](docs/WEB_APP.md).**

```
Admin Arun (web app): Client Seeds Lifestyle · Create Beta Report · Ravi · due 21-12-2026 05:00 PM
Bot → Ravi: Hi Ravi, A new task has been assigned to you by Arun. Client: … Due Date: … Ref: T-0001
Bot → Ravi (+1h / +2h / +3h): Your task is still pending … second reminder … final reminder
Bot → Arun (+4h): Task assigned to Ravi has not been completed within the expected time …
Ravi: marks it completed in the app, or replies Done → no more messages
```

## Project layout

```
backend/                     Python API (FastAPI) and everything it needs
  app/                       the application package (imported as `app`)
    main.py                  FastAPI routes: /webhook, /trigger-reminders, /health, /admin/* (test only), serves frontend/dist
    web.py                   web app REST API (/api/...): tasks, clients, outlets, employees, logins, dashboard, reports
    auth.py                  Supabase Auth login check, login creation, reset emails
    config.py                settings, APP_ENV=test|production, production guards
    db.py                    all database calls (Postgres functions via Supabase RPC)
    whatsapp.py              Meta Graph API client + webhook signature check
    parser.py                "@Ravi task", "Done", "Done T-0001", list replies
    messages.py              every message text + the 4 WhatsApp template definitions
    tasks.py                 inbound pipeline: dedupe, identify, create / complete task, 131047 resend
    notifier.py              send one notification: re-check, template or free-form, record, retry
    scheduler.py             the 5-minute run: claim due stages, deliver
    timeutil.py              UTC storage, IST display
  database/
    migrations/              001–009, run in order in the Supabase SQL Editor (all re-runnable)
    seeds/                   seed_test.sql, seed_production.sql
    setup/                   setup_foresight_team.sql, vault_secrets.sql (one-time setup)
  tests/                     unit tests, full workflow + web API tests against real Postgres (Meta mocked), e2e/
  scripts/                   templates.py (export/submit/status), send_test_webhook.py
  whatsapp_templates/        whatsapp_templates.json (submit to Meta)
  postman/                   collection: webhook (auto-signed), scheduler, admin tools
  requirements.txt           Python packages (requirements-dev.txt adds test tools)
frontend/                    React + TypeScript web app (Vite)
  src/                       pages/, components/, components/three/ (3D scenes), lib/, api.ts, styles.css
  public/                    logo and favicon
  dist/                      the built app, committed; FastAPI serves it (no Node build on Railway)
docs/                        RAILWAY, WEB_APP, RUNBOOK, TESTING, MESSAGES, ARCHITECTURE, TROUBLESHOOTING, ...
railway.json                 Railway start command (`uvicorn app.main:app --app-dir backend`), health check
requirements.txt             points Railway at backend/requirements.txt
pytest.ini                   runs backend/tests from the project root
.env.test.example            copy to .env.test (never commit .env files)
```

## Quick start (local)

Run everything from the project root:

```powershell
.venv\Scripts\activate
pip install -r backend/requirements-dev.txt
copy .env.test.example .env.test                         # fill in values (never commit this file)
uvicorn app.main:app --app-dir backend --reload          # http://127.0.0.1:8000
pytest backend/tests/test_unit.py                        # all tests: set TEST_DATABASE_URL, then `pytest`
cd frontend; npm install; npm run build; cd ..           # after changing frontend/src (commit frontend/dist)
```

Scripts run from the backend folder: `cd backend; python -m scripts.templates status`.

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
