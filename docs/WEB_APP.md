# Foresight Consulting Task Manager (web app)

Tasks are now created in a web app instead of WhatsApp messages. WhatsApp still sends the instant
notification, the three reminders and the escalation, and employees can still reply **Done** to close
their own task.

```
Login → Dashboard → Create task (client, title, assignee, start, due, priority)
  → saved in Supabase → instant WhatsApp to the assignee
  → reminders at start + 1h, 2h, 3h (only while the task is open)
  → escalation to the task creator at start + 4h
  → assignee marks it completed (app or WhatsApp "Done") → everything still queued stops
```

## What was added

| Area | Files |
|---|---|
| Database | `sql/008_task_management.sql` (re-runnable, additive): Manager role, login email link, `clients`, task fields (client, title, description, start, due, priority, status), overdue tracking, reporting-line permissions, web functions, read-only row-level security for logged-in users |
| Team setup | `sql/setup_foresight_team.sql` (one-time): roles, reporting lines and the first Admin's email |
| Backend | `app/web.py` (REST API under `/api`), `app/auth.py` (Supabase Auth login check), wording and templates in `app/messages.py`, switch in `app/tasks.py`, settings in `app/config.py`, routing in `app/main.py` |
| Web app | `web/` (React + TypeScript). The built app is committed in `web/dist`, and FastAPI serves it from the same Railway service |
| Tests | `tests/test_web.py` (20 tests), `tests/e2e/` (local browser run with a stand-in login server) |

Nothing existing was removed. The WhatsApp webhook, scheduler, retries, delivery tracking and "Done"
replies work as before.

## Roles

| Role | Sees | Can assign to |
|---|---|---|
| Admin | Everything | Anyone, or themselves |
| Manager | Own tasks, plus everyone who reports to them (directly or through a TL) | Self, or anyone below them |
| Team Leader | Own tasks, plus their reporting users | Self, or their reporting users |
| User | Own tasks only | Self only (personal tasks) |

- **Reports to:** set in Employees. Users report to a TL, a TL to a Manager, and a Manager to an Admin.
- **Who can complete or change status:** the assignee, the creator, anyone above the assignee, or an Admin.
- **Who can edit or cancel:** the creator or an Admin.
- **Where the rules run:** in Postgres, not just the screen. Logged-in users also get read-only database access that row-level security limits to the same rules. All writes go through the backend.

## Reminder and escalation rules

- **Reminders and escalation:** counted from the task's **start time**, but never before the task was
  created. A task back-dated to start 5 hours ago is not escalated the moment it is saved; a task that
  starts tomorrow gets nothing until tomorrow.
- **Reminders:** start + 1h, 2h and 3h (final), each sent once.
- **Escalation:** start + 4h, sent to the **creator**. For a self-assigned task it goes to the person's "Reports to" manager, or is skipped if they have none.
- **Overdue** is a separate rule: an open task past its due time. It is shown in the app, but doesn't send a message.
- **Completing or cancelling** stops every reminder and escalation that hasn't gone out yet.
- **After downtime:** only the latest due stage is sent; the earlier ones are marked skipped.
- **Duplicate sends** can't happen: there is one row per task per stage, plus row locking.

## One-time setup (test project first, then production)

### 1. Supabase SQL Editor
1. Run `sql/008_task_management.sql`. It's safe to run again.
2. Open `sql/setup_foresight_team.sql`, replace `REPLACE_WITH_EMAIL` with the first Admin's login email, and run it.

### 2. Supabase → Authentication
1. **Sign In / Providers → Email:** keep it enabled, and turn **off** "Allow new users to sign up". Only Admins create logins.
2. **URL Configuration:**
   - **Site URL** = your Railway URL.
   - **Redirect URLs:** add `https://<your-railway-url>/reset-password`.
3. **Users → Add user → Create new user:** enter the first Admin's email and a password, and tick **Auto Confirm User**.
4. **Emails → SMTP Settings** (needed for "Forgot password"): Supabase's built-in sender only delivers to members of your Supabase team, so connect a free SMTP sender. Options are Brevo, or Gmail with an app password from the company mailbox. Until then, an Admin can reset anyone's password from **Employees → Reset password**.

### 3. Railway → whatsapp-task-bot → Variables
| Variable | Value |
|---|---|
| `SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API Keys → **Publishable key** (`sb_publishable_...`). Safe for the browser |
| `PUBLIC_APP_URL` | `https://whatsapp-task-bot-production-45ce701c.up.railway.app` (no trailing `/`) |
| `WHATSAPP_TASK_CREATION` | `false` |

Railway redeploys automatically. Open the URL; you should see the Foresight sign-in page.

### 4. Meta → WhatsApp Manager → Message templates
Submit the two new UTILITY templates:
- `task_assignment_v2`: adds Client and Due.
- `task_escalation_v2`: adds Client, Status and Elapsed time.

The text is in `templates/whatsapp_templates.json`, or run `python -m scripts.templates submit`. The two reminder templates (`*_v2`) are unchanged. Templates are only used when the person hasn't messaged the bot in the last 24 hours. Until they're approved, keep `TEMPLATE_MODE=never` for testing.

### 5. First login
1. Sign in as the first Admin.
2. Go to **Clients** and add your clients. `Foresight Consulting (Internal)` was already added by the setup script.
3. Go to **Employees** and, for each person, check their role, **Reports to**, WhatsApp number and login email.
4. Click **Create login**, generate a password, and send it to them privately. They can change it later with "Forgot password".

## Using it

| Page | Who | What |
|---|---|---|
| Dashboard | Everyone | 8 KPI cards (each opens the filtered list), the overdue list, what's due next, and team performance |
| Tasks | Everyone | Full table with filters (client, assignee, creator, status, priority, date range, overdue), search by Task ID or title, CSV export |
| Create task | Everyone | Users see only themselves in "Assigned to" |
| Task details | Everyone who can see the task | All fields, the activity timeline, every WhatsApp notification (status, delivered/read times, error, message ID), and the messages themselves |
| Reminders & escalations | Admin, Manager, TL | Every notification across the tasks they can see |
| Reports | Everyone (limited to their visible tasks) | Client-, employee-, manager- and TL-wise; by creator; daily, weekly and monthly. Includes completion rate, on-time vs late, average hours to complete, reminders and escalations, and CSV export |
| My team / Organization | Admin, Manager, TL | Reporting tree with each person's task counts |
| Clients, Employees, System settings | Admin | Manage clients, people, roles and logins; settings are read-only |

## API

All routes need `Authorization: Bearer <Supabase access token>` except `/api/public-config`.

```
GET  /api/me                      GET  /api/assignable            GET  /api/dashboard?filters
GET  /api/tasks?filters           POST /api/tasks                  GET  /api/tasks/{id}
PATCH /api/tasks/{id}             POST /api/tasks/{id}/status      POST /api/tasks/{id}/cancel
GET  /api/tasks/export.csv        GET  /api/notifications          GET  /api/reports?group=…
GET  /api/reports/export.csv      GET/POST/PUT /api/clients        GET/POST/PUT /api/employees
POST /api/employees/{id}/login    GET  /api/settings
```

Filters: `scope` (mine | assigned_by_me | team | all), `status` (not_started | in_progress | overdue |
pending | completed | cancelled), `client_id`, `assignee_id`, `creator_id`, `priority`, `date_field`
(created_at | start_at | due_at | completed_at), `date_from`, `date_to` (inclusive, IST), `overdue`,
`q`, `sort`.

## Development

```powershell
# backend tests (needs a throwaway local Postgres, never Supabase)
$env:TEST_DATABASE_URL="postgresql://postgres:pg@localhost/ftm_test"; python -m pytest -q

# web app: edit web/src, then rebuild and commit web/dist
cd web; npm install; npm run build
```

`npm run dev` serves the app on :5173 and forwards `/api` to a backend on :8000.

## Known limits

- **Timing:** reminders can be up to 5 minutes late, because the scheduler runs every 5 minutes.
- **Templates:** WhatsApp messages to someone who hasn't messaged the bot in 24 hours need approved templates (step 4).
- **Forgot-password emails:** these need custom SMTP (step 2.4).
- **Reassigning:** not allowed by design. Cancel and create a new task, so each person's reminder history stays accurate.
- **CSV export:** limited to 20,000 rows.
