# Setup & Deploy Runbook (TEST environment)

Order: GitHub → Supabase → local run → Render → Meta webhook → scheduler → templates → smoke test.
Production uses the same steps with a second Supabase project and Render service
(see PRODUCTION_MIGRATION.md).

---

## 1. GitHub (already done)

Repo: `whatsapp-task-bot` (private). Copy this project's files into your local clone, then:

```powershell
git add .
git status          # make sure NO .env.test / .env file is listed
git commit -m "Complete task bot: SQL, app, tests, docs"
git push
```

`.gitignore` blocks `.env`, `.env.*` (except the two `*.example` files) and `.venv/`.

---

## 2. Supabase TEST project

1. https://supabase.com/dashboard → **New project** → name `wa-task-bot-test`, region **Mumbai
   (ap-south-1)**, generate a strong DB password (store it in your password manager), plan **Free**.
2. **SQL Editor → New query**, paste and **Run** each file in this exact order:
   1. `sql/001_extensions.sql`
   2. `sql/002_schema.sql`
   3. `sql/003_functions.sql`
   4. `sql/004_views.sql`
   5. `sql/005_security.sql`
   6. `sql/seed_test.sql` (edit the 5 numbers first: your Meta test recipients, digits only, e.g. `919876543210`)
   All files are re-runnable.
3. Check: **Table Editor → employees** shows your 5 people.
4. **Project Settings → API Keys**: copy the **Project URL** → `SUPABASE_URL`, and a **Secret key**
   (`sb_secret_…`) → `SUPABASE_SERVICE_KEY`. If the app can't connect with it, use the
   **Legacy API keys → service_role** key instead. Never use the publishable/anon key, never put
   the secret key in a browser or in Git.

Steps 7 (Vault + cron) come after Render, because they need the Render URL.

---

## 3. Run locally (Windows, VS Code terminal)

```powershell
cd C:\Users\fores\Desktop\WA_I\whatsapp-task-bot-new
.venv\Scripts\activate
pip install -r requirements-dev.txt
copy .env.test.example .env.test       # then fill in the values in VS Code
uvicorn app.main:app --reload
```

- http://127.0.0.1:8000/health → `{"status":"ok"}`
- http://127.0.0.1:8000/health/ready → `"database":"ok"` (Supabase connection works)
- http://127.0.0.1:8000/docs → interactive API page

Unit tests (no database needed): `pytest tests/test_unit.py`

To try the flow before Meta is connected, set `DRY_RUN=true` and use **POST /admin/inbound-text**
in `/docs` (header `X-Admin-Token`). Messages are printed to the terminal instead of sent.

---

## 4. Render (free web service)

1. https://dashboard.render.com → **New → Web Service** → connect GitHub → pick `whatsapp-task-bot`.
2. Settings:
   - Language: **Python 3** · Branch: `main` · Region: **Singapore**
   - Build command: `pip install -r requirements.txt`
   - Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - Instance type: **Free**
3. **Environment variables**: add every line of your `.env.test` (key = value), plus
   `PYTHON_VERSION=3.11.11`.
4. **Advanced → Health Check Path**: `/health`.
5. **Create Web Service**. Wait for “Your service is live”. Your URL looks like
   `https://whatsapp-task-bot-xxxx.onrender.com`.
6. Open `https://…onrender.com/health/ready` → `database: ok`.

Updating later: `git push` → Render redeploys automatically (Dashboard → Events shows progress,
**Logs** shows errors).

---

## 5. Meta webhook

1. https://developers.facebook.com/apps → your app → **WhatsApp → Configuration**.
2. **Webhook → Edit**:
   - Callback URL: `https://…onrender.com/webhook`
   - Verify token: the exact `META_VERIFY_TOKEN` value
   - **Verify and save** (Render must be awake: open `/health` first if it slept).
3. **Webhook fields → Manage → subscribe `messages`** (covers incoming messages AND delivery
   statuses sent/delivered/read/failed).
4. If no events arrive later, subscribe the app to the WhatsApp Business Account once:
   ```bash
   curl -X POST "https://graph.facebook.com/v24.0/<WABA_ID>/subscribed_apps" \
        -H "Authorization: Bearer <ACCESS_TOKEN>"
   ```
5. **Token:** the temporary token from API Setup expires after ~24h. For anything beyond a quick
   test create a System User token: **Business Settings → Users → System users → Add** (Admin) →
   **Assign assets**: your app + WhatsApp account (full control) → **Generate token** → select the
   app → permissions `whatsapp_business_messaging`, `whatsapp_business_management` → expiry
   **Never**. Put it in Render → `WHATSAPP_ACCESS_TOKEN` → **Save** (Render restarts).

---

## 6. Templates (needed for messages outside the 24h window)

Submit the 4 UTILITY templates from `templates/whatsapp_templates.json`, either:

- **Script** (uses your local `.env.test`): `python -m scripts.templates submit` then
  `python -m scripts.templates status` until all show `APPROVED`, or
- **WhatsApp Manager → Message templates → Create template**: Category **Utility**, name and body
  exactly as in docs/MESSAGES.md, language **English (en)**, add the sample values.

Until they are approved, test with people who messaged the bot in the last 24h (free-form is used
automatically), or set `TEMPLATE_MODE=never` temporarily.

---

## 7. Scheduler: Supabase Vault + pg_cron

1. Generate `CRON_SECRET` (already in Render). In Supabase **SQL Editor**, open
   `sql/vault_secrets.sql`, replace the URL with your Render URL and the secret with `CRON_SECRET`,
   **Run**, then close the tab **without saving**.
2. Run `sql/006_cron.sql`.
3. Check after 5–10 minutes:
   ```sql
   select jobname, schedule, active from cron.job;
   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
   select status_code, content, created from net._http_response order by created desc limit 5;
   ```
   `status_code = 200` and content like `{"claimed":0,...}` means the scheduler works.

---

## 8. Smoke test (real phones)

| # | Action | Expected |
|---|---|---|
| 1 | From the TL's phone send to the test number: `TASK @Ravi Create beta report` | TL gets “✅ Task created … T-0001”. Ravi gets the assignment |
| 2 | Supabase → `select * from v_pending_tasks;` | T-0001 pending, age ~0 |
| 3 | `/docs` → POST `/admin/simulate-age` `{"ref":"T-0001","minutes":65}` → POST `/admin/run-scheduler` | Ravi gets “Reminder 1 …” |
| 4 | Repeat with 125, 185, 245 minutes | Reminder 2, Final reminder, then the TL gets the escalation |
| 5 | Ravi replies `Done` | “Task completed successfully. Thank you!”; task completed; no further messages |

Full test plan: docs/TESTING.md.
