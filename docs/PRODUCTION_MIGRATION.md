# Production migration checklist

No code changes. You create a second Supabase project and a second Railway service, and set
`APP_ENV=production`. The test setup keeps working for future testing.

## A. Meta
- [ ] Business verification shows **Verified** (Business Settings → Security Centre).
- [ ] WhatsApp Manager → **Phone numbers → Add phone number**: a number not registered on any
      WhatsApp app (or migrated from WhatsApp Business app), verify by SMS/voice, set display name
      and wait for display-name approval.
- [ ] Note the production **Phone number ID** and **WhatsApp Business Account ID**.
- [ ] **Payment method** added in WhatsApp Manager (required for templates on real numbers; billed
      in INR per delivered message, see ARCHITECTURE.md §6).
- [ ] **Permanent System User token** with `whatsapp_business_messaging` and
      `whatsapp_business_management`, assets: app + production WABA (RUNBOOK §5).
- [ ] Templates re-submitted **in the production WABA** (`APP_ENV=production` locally +
      `cd backend; python -m scripts.templates submit`, or WhatsApp Manager) and all `APPROVED`.
- [ ] Check your current messaging limit in WhatsApp Manager → Insights (new numbers start limited
      for business-initiated messages; it rises with quality and volume).
- [ ] Two-step verification PIN set on the number and stored safely (wrong PINs can lock the account).

## B. Supabase (new project `wa-task-bot-prod`)
- [ ] Run `001`–`005`, then `seed_production.sql` with your real team (this sets
      `environment = production`, which makes the database refuse simulations).
- [ ] Copy Project URL + secret key for Railway.
- [ ] Backups: the free plan has none. Weekly export: Database → Backups is Pro-only, so run
      `pg_dump` with the connection string (Project Settings → Database) or export key tables as CSV.

## C. Railway (new environment or service `whatsapp-task-bot-prod`)
- [ ] Same repo/branch; `railway.json` sets the start command and health check.
- [ ] Environment = `.env.production.example` with production values; **new** `CRON_SECRET`,
      `META_VERIFY_TOKEN`; `ADMIN_TOKEN` empty; `TIME_SCALE=1`; `DRY_RUN=false`.
- [ ] `/health/ready` → database ok. Startup fails on purpose if a test-only setting is present.

## D. Wire up
- [ ] Meta app → WhatsApp → Configuration: callback `https://<prod-railway-domain>/webhook`, new
      verify token, subscribe `messages`. The app has one default callback URL; to keep the test
      service receiving events from the test WABA as well, either use a separate Meta app for
      testing or set a per-WABA override callback (Graph API `subscribed_apps`, see Meta's webhook docs).
- [ ] `POST /<PROD_WABA_ID>/subscribed_apps` if events don't arrive.
- [ ] Production Supabase: `vault_secrets.sql` (prod URL + prod CRON_SECRET), then `006_cron.sql`.

## E. Final end-to-end test (real numbers)
- [ ] TL assigns a task → employee receives assignment template.
- [ ] Wait for the natural 1h reminder (or temporarily set `REMINDER_1_MINUTES=5` …
      `ESCALATION_MINUTES=20` on the production service, then restore 60/120/180/240).
- [ ] Employee replies Done → confirmation; `v_pending_tasks` empty.
- [ ] `net._http_response` shows 200 every 5 minutes.
- [ ] Inform the team of the commands (docs/MESSAGES.md → Accepted commands).

## WhatsApp rules to remember
- A person's message opens a 24h window; inside it free-form messages are allowed. Outside it only
  approved templates. The bot handles this automatically (`TEMPLATE_MODE=auto`).
- Everyone must have opted in to receive messages from the business number; adding them to the
  `employees` table is your internal record of that, so tell staff before go-live.
- Since 1 Oct 2026 in India: utility templates ₹0.115 each (in or out of window), service
  messages ₹0.115 after 1,000 free per month, plus 18% GST.
