# Phase 1: WhatsApp Task Assignment, Reminder and Escalation

## Changes in this version

| File | Change |
|---|---|
| `backend/app/parser.py` | `@Name` then `Task: ...` on the next line no longer keeps the word "Task:" in the task text |
| `backend/app/tasks.py` | Group messages are processed only for groups listed in `authorized_groups` with `tasks_enabled = true`; stuck-message recovery |
| `backend/app/db.py`, `backend/app/scheduler.py`, `backend/app/config.py` | Group lookup, recovery call at the start of each scheduler run, two recovery settings |
| `backend/app/main.py` | `/docs`, `/redoc` and `/openapi.json` are off when `APP_ENV=production`; recovery wiring |
| `backend/database/migrations/007_groups_and_recovery.sql` | New: `authorized_groups`, `get_group_config`, `whatsapp_messages.created_at`, `claim_stuck_messages` |
| `backend/tests/conftest.py` | Removed a stray line that stopped the suite loading; tests use the current time |
| `backend/tests/test_unit.py`, `backend/tests/test_workflow.py` | 13 new tests |
| `railway.json`, `.python-version`, `docs/RAILWAY.md` | New; Railway deployment |
| `render.yaml` and Render wording in the docs | Removed |

No existing API route, table or column was changed or removed.

## Supabase migration

Run `backend/database/migrations/007_groups_and_recovery.sql` once in the SQL Editor (re-runnable). It adds the
`authorized_groups` table and the recovery function. Existing rows in `whatsapp_messages` are never replayed.

Manage groups without code (Table Editor, or SQL):

```sql
insert into public.authorized_groups (whatsapp_group_id, group_name)
values ('<group id from the webhook>', 'Foresight Ops')
on conflict (whatsapp_group_id) do update set group_name = excluded.group_name, tasks_enabled = true;

update public.authorized_groups set tasks_enabled = false where group_name = 'Foresight Ops';
```

A group that is not listed, or is listed with `tasks_enabled = false`, never creates or closes tasks.
Rejections are logged in `task_activity_logs` (`group_rejected_not_authorized`).

## Groups: what Meta supports

Groups need an Official Business Account (OBA). The business number creates the group, people
join by invite link, and a group holds at most 8 people. The group code path in this app
(`GROUPS_ENABLED=true`) follows Meta's documented payload (`group_id` on the message, `recipient_type: group`
when replying) but has only been tested with a mocked Meta, not against a live group. Until the number is
an OBA, use direct messages to the bot; they work today.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/` , `/health`, `/health/ready` | none | status; database connectivity |
| GET | `/webhook` | verify token | Meta webhook verification |
| POST | `/webhook` | `X-Hub-Signature-256` | inbound messages and delivery statuses |
| POST | `/trigger-reminders` | `X-Cron-Secret` | reminders, escalation, message recovery (called by Supabase every 5 min) |
| POST | `/admin/simulate-age`, `/admin/run-scheduler`, `/admin/inbound-text`; GET `/admin/pending` | `X-Admin-Token`, test only | testing tools, return 404 in production |

## Test results

Run with a local Postgres (`TEST_DATABASE_URL` set), Meta mocked: **64 passed, 0 failed.**
Covered: webhook signature, group authorization (unknown, disabled, authorized, groups off), employee
identification, message parsing (including the new format), task creation, instant notification, reminders
at 1h/2h/3h, escalation at 4h, completion, reminder cancellation, duplicate webhooks, unauthorized
completion and assignment, Meta send failures with retry, overlapping scheduler runs, catch-up after
downtime, delivery statuses, time scaling, stuck-message recovery, production guards.

Not covered by automated tests: real Meta delivery, a real Official Business Account group, Railway itself.

## Known limitations

- Reminders to an employee who has not messaged the bot in the last 24 hours need approved templates
  (`TEMPLATE_MODE=auto`). With `never`, such sends fail and are recorded.
- Who may close a task: the assignee, the assigner, the assignee's team leader, or an admin. Restricting
  this to the assignee only is a small change if you want it.
- Reminders are checked every 5 minutes, so a reminder can arrive up to 5 minutes after its hour mark.
- Recovery can repeat a reply (for example "already completed") if a restart happened after the first reply.
- Group handling is untested against live Meta groups.
