# Architecture

## 1. Platform verification (checked 3 Dec 2026)

| # | Capability | Supported? | Condition | Source |
|---|---|---|---|---|
| 1 | Receive group messages via webhook | Yes | Message object carries `group_id` | [Groups messaging](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/groups-messaging/) |
| 2 | Identify group participant | Yes | `from` (phone) + `contacts[].profile.name` | same |
| 3 | Detect @mentions in groups | **Not documented** | No mentions field in the webhook; text parsing only | same |
| 4 | Send to a group | Yes | `recipient_type: "group"`, `to: <group_id>` | [Send messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) |
| 5 | Groups eligibility | **Official Business Account (OBA) required** | Plus Cloud API number, group webhook fields, `whatsapp_business_messaging` | [Groups get started](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/get-started/) |
| 6 | Join existing ordinary groups | **No** (not documented) | Groups are created via API; invite-link only | same |
| 7 | Groups on test number / unverified business | **No** (inference: neither is an OBA) | — | same |
| 8 | Interactive messages in groups | **Not listed** | Group types: text, media, text/media templates | [Groups messaging](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/groups-messaging/) |
| 9 | 24h customer-service window | Rule | Opens/refreshes on each user message; afterwards templates only; business messages never open it | [Send messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages) |
| 10 | Reply buttons / list messages (1:1) | Yes, **inside window only** | 3 buttons; list ≤ 10 rows | [Buttons](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages) · [Lists](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages) |
| 11 | India pricing from 1 Oct 2026 | ₹0.115 utility / service; ₹0.8631 marketing | 1,000 free service messages per number/month; in-window utility now billable; +18% GST | [Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) |
| 12 | Test number | Yes | Free, max 5 verified recipients, templates without payment method | [Get started](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/) |

**Input mode:** 1:1 to the business number (active). Group mode is implemented behind the same
`InputParser` interface and switched off (`GROUPS_ENABLED=false`) until the number is an OBA.

## 2. Hosting decision

**Python FastAPI on Railway + Supabase Postgres + Supabase pg_cron as scheduler.**

- Python matches the team's skills and the existing local setup.
- pg_cron (inside Supabase) calls `POST /trigger-reminders` every 5 minutes through pg_net. This
  is the scheduler, and it keeps the Supabase free project active (pauses after 7 days of low
  activity). Railway runs the service continuously, so it does not sleep.
- Messages saved but never processed (for example after a restart) are re-processed by the same
  5-minute run (`claim_stuck_messages`).
- All atomic logic (claiming due reminders, completion, idempotency) runs in Postgres functions, so
  correctness does not depend on the web server.
- Cost: Railway's free trial is limited (about 30 days or its credit). A service that must stay
  online needs a paid Railway plan (Hobby, about $5 per month). Confirm current pricing at
  https://docs.railway.com/pricing before relying on it.

Rejected: Supabase Edge Functions (TypeScript; would discard the Python work), Cloudflare Workers
(10 ms CPU on free), Railway / Fly.io / Koyeb (no usable free compute in 2026), GitHub Actions cron
(delays of 30+ min, dropped runs, auto-disabled after 60 days without repository activity).

## 3. Corrected workflow

```mermaid
flowchart TD
  A["TL → bot (1:1): TASK @Ravi Create beta report"] --> V{Signature OK?<br/>wa_message_id new?}
  V -- no --> X[401 / duplicate ignored]
  V -- yes --> S{Sender in employees?}
  S -- no --> U[Log, no reply]
  S -- yes --> D{Done / Done T-xxxx / list choice?}
  D -- yes --> C1{1 pending · ref · choice}
  C1 -- "≥2 pending, bare Done" --> L[Interactive list of open tasks]
  C1 -- "not assignee/assigner/TL/admin" --> W[Reject: unauthorized]
  C1 -- ok --> K["completed + completed_at + completion_message_id<br/>cancel queued reminders<br/>'Task completed successfully. Thank you!'"]
  D -- no --> R{Sender is TL/admin and @mention found?}
  R -- employee --> RJ[Reject: only TLs assign]
  R -- yes --> T["create_task(): pending, short_ref T-0001<br/>UNIQUE(source_message_id, assigned_to)"]
  T --> N1[Instant notification to assignee]
  T --> N2[Confirmation to TL]
  CR[["pg_cron */5 → POST /trigger-reminders"]] --> Q["claim_due_notifications()<br/>age ≥ threshold AND stage not created<br/>FOR UPDATE SKIP LOCKED"]
  Q --> RC{Task still pending?<br/>re-checked right before send}
  RC -- no --> Z[Skip]
  RC -- "≥1h" --> M1[Reminder 1 → reminder_count 1]
  RC -- "≥2h" --> M2[Reminder 2 → reminder_count 2]
  RC -- "≥3h" --> M3[Final reminder → reminder_count 3]
  RC -- "≥4h" --> E[Escalation to assigning TL → escalation_sent_at]
```

Delivery choice for each notification (`TEMPLATE_MODE=auto`): free-form text if the recipient
messaged the bot within the last 24h (minus 30 min safety), otherwise the approved UTILITY template.
If Meta still answers 131047 (window closed) the template is sent instead. Failed sends are retried
with exponential backoff (60s, 120s, 240s, …) up to `MAX_SEND_ATTEMPTS`, then marked `failed`;
later stages are not blocked.

## 4. System architecture

```mermaid
flowchart LR
  TL((Team Leader)) <--> META[Meta WhatsApp Cloud API]
  EMP((Employee)) <--> META
  META -- "POST /webhook (X-Hub-Signature-256)" --> API["FastAPI on Railway<br/>200 immediately, work in background"]
  API -- "Graph API /messages" --> META
  API -- "RPC (service key)" --> DB[("Supabase Postgres<br/>RLS on, service role only")]
  CRON[["pg_cron every 5 min"]] -- "pg_net POST /trigger-reminders<br/>X-Cron-Secret from Vault" --> API
  DB --- CRON
```

## 5. Data model

| Table | Purpose | Key constraints |
|---|---|---|
| `employees` | People, roles (employee / team_leader / admin), team leader link, last inbound time (24h window) | `whatsapp_number` unique, active names unique |
| `tasks` | One row per assignee per task | `short_ref` unique (T-0001), `UNIQUE(source_message_id, assigned_to)` |
| `task_notifications` | Every outgoing stage with delivery tracking | `UNIQUE(task_id, kind)`, `wa_message_id` unique |
| `whatsapp_messages` | Raw inbound/outbound log | `wa_message_id` unique (webhook dedupe) |
| `task_activity_logs` | Audit trail of every action | — |
| `app_settings` | `environment` = test / production (DB-level guard for simulations) | — |

Views: `v_pending_tasks` (age, next stage, IST times), `v_task_history`.

## 6. Monthly cost (~20 employees, 30 tasks/day ≈ 900 tasks/month)

| Item | Typical | Worst case |
|---|---|---|
| Utility templates (assignments + reminders) | 1,800 × ₹0.115 = ₹207 | 3,600 × ₹0.115 = ₹414 |
| Service messages after 1,000 free | 940 × ₹0.115 = ₹108 | 1,750 × ₹0.115 = ₹201 |
| **WhatsApp incl. 18% GST** | **≈ ₹372** | **≈ ₹726** |
| Railway (paid plan, about $5 per month), Supabase free (2 projects), GitHub, pg_cron | see Railway pricing | see Railway pricing |
| Test phase (Meta test number) | ₹0 | ₹0 |

`TEMPLATE_MODE=auto` sends free-form inside open windows, which uses the free 1,000 service messages
first, so real cost is at or below these figures. `TL_CONFIRMATION=false` saves up to ~₹106/month.
