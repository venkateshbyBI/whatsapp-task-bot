# Setup & Deploy Runbook (TEST environment)

Order: GitHub → Supabase → local run → Railway → Meta webhook → scheduler → templates → smoke test.
Production uses the same steps with a second Supabase project and Railway service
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
   1. `backend/database/migrations/001_extensions.sql`
   2. `backend/database/migrations/002_schema.sql`
   3. `backend/database/migrations/003_functions.sql`
   4. `backend/database/migrations/004_views.sql`
   5. `backend/database/migrations/005_security.sql`
   6. `backend/database/seeds/seed_test.sql` (edit the 5 numbers first: your Meta test recipients, digits only, e.g. `919876543210`)
   All files are re-runnable.
3. Check: **Table Editor → employees** shows your 5 people.
4. **Project Settings → API Keys**: copy the **Project URL** → `SUPABASE_URL`, and a **Secret key**
   (`sb_secret_…`) → `SUPABASE_SERVICE_KEY`. If the app can't connect with it, use the
   **Legacy API keys → service_role** key instead. Never use the publishable/anon key, never put
   the secret key in a browser or in Git.

Steps 7 (Vault + cron) come after Railway, because they need the Railway URL.

---

## 3. Run locally (Windows, VS Code terminal)

```powershell
cd C:\Users\fores\Desktop\WA_I\whatsapp-task-bot-new
.venv\Scripts\activate
pip install -r backend/requirements-dev.txt
copy .env.test.example .env.test       # then fill in the values in VS Code
uvicorn app.main:app --app-dir backend --reload
```

- http://127.0.0.1:8000/health → `{"status":"ok"}`
- http://127.0.0.1:8000/health/ready → `"database":"ok"` (Supabase connection works)
- http://127.0.0.1:8000/docs → interactive API page

Unit tests (no database needed): `pytest backend/tests/test_unit.py`

To try the flow before Meta is connected, set `DRY_RUN=true` and use **POST /admin/inbound-text**
in `/docs` (header `X-Admin-Token`). Messages are printed to the terminal instead of sent.

---

## 4. Railway

Full steps: **docs/RAILWAY.md**. Short version: Railway → New Project → Deploy from GitHub repo →
pick `whatsapp-task-bot`, add every line of your `.env.test` as a Variable, generate a public
domain, open `https://<your-domain>/health/ready` → `database: ok`.
`railway.json` in the repo already sets the start command, the `/health` health check and the
restart policy. Updating later: `git push` → Railway redeploys automatically.

---

## 5. Meta webhook

1. https://developers.facebook.com/apps → your app → **WhatsApp → Configuration**.
2. **Webhook → Edit**:
   - Callback URL: `https://<your-railway-domain>/webhook`
   - Verify token: the exact `META_VERIFY_TOKEN` value
   - **Verify and save** (open `/health` first to confirm the app is live).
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
   **Never**. Put it in Railway → service → Variables → `WHATSAPP_ACCESS_TOKEN` (Railway redeploys).

---

## 6. Templates (needed for messages outside the 24h window)

Submit the 4 UTILITY templates from `backend/whatsapp_templates/whatsapp_templates.json`, either:

- **Script** (uses your local `.env.test`): `cd backend; python -m scripts.templates submit` then
  `cd backend; python -m scripts.templates status` until all show `APPROVED`, or
- **WhatsApp Manager → Message templates → Create template**: Category **Utility**, name and body
  exactly as in docs/MESSAGES.md, language **English (en)**, add the sample values.

Until they are approved, test with people who messaged the bot in the last 24h (free-form is used
automatically), or set `TEMPLATE_MODE=never` temporarily.

---

## 7. Scheduler: Supabase Vault + pg_cron

1. Generate `CRON_SECRET` (already in Railway). In Supabase **SQL Editor**, open
   `backend/database/setup/vault_secrets.sql`, replace the URL with your Railway URL and the secret with `CRON_SECRET`,
   **Run**, then close the tab **without saving**.
2. Run `backend/database/migrations/006_cron.sql`.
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
