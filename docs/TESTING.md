# Testing

## 1. Automated tests

| Suite | Needs | Command |
|---|---|---|
| `backend/tests/test_unit.py` (parser, signatures, templates, config guards) | nothing | `pytest backend/tests/test_unit.py` |
| `backend/tests/test_workflow.py` (full app + real SQL, Meta mocked) | an empty, throwaway PostgreSQL | `pytest` with `TEST_DATABASE_URL` set |

The integration suite **wipes the database it points to**. Use a local PostgreSQL 15+ (Windows
installer: https://www.postgresql.org/download/windows/), create an empty database `wa_pytest`, then:

```powershell
$env:TEST_DATABASE_URL = "postgresql://postgres:YOURPASSWORD@localhost:5432/wa_pytest"
pytest
```

It refuses to run against any URL containing `supabase`.

Scenario coverage (`backend/tests/test_workflow.py`):

| # | Scenario | Test |
|---|---|---|
| 1–3 | TL creates task · instant notification · saved | `test_01_02_03_…` |
| 4–7 | Reminders at 1h/2h/3h (once each) · escalation at 4h | `test_04_to_07_…` |
| 8–11 | Done → completed → reminders stop → no escalation | `test_08_to_11_…`, `test_10b_…` |
| 12 | Duplicate webhooks | `test_12_…` |
| 13 | Send failures: retry, permanent failure, max attempts | `test_13_…`, `test_13b_…` |
| 14 | Multiple employees | `test_14_…` |
| 15 | One employee, several pending tasks (list + Ref) | `test_15_…` |
| 16 | Unauthorized completion / assignment | `test_16_…` |
| + | Catch-up after downtime, overlapping runs, status webhooks, unknown sender, unknown employee, 24h-window choice, test allowlist, time scale, webhook security, production guards | remaining tests |

## 2. Manual test plan on the Meta test number

Prerequisites: RUNBOOK steps 2–7 done, people in `seed_test.sql` = your test recipients,
`TEST_ALLOWED_RECIPIENTS` contains the same numbers.

Two ways to skip the 4-hour wait (both refused in production, by the app and by the database):
- **Simulate age:** POST `/admin/simulate-age` `{"ref":"T-0001","minutes":185}` then POST `/admin/run-scheduler`.
- **Time scale:** set `TIME_SCALE=60` on the test Railway service → reminders at 1, 2, 3 min,
  escalation at 4 min (pg_cron runs every 5 min; use `/admin/run-scheduler` for exact timing).

| # | Steps | Expected result |
|---|---|---|
| 1 | TL phone → `TASK @Ravi Create beta report` | TL confirmation with T-000x |
| 2 | — | Ravi receives assignment (template if he hasn't messaged in 24h) |
| 3 | `select * from v_pending_tasks;` | Row present, status pending, reminder_count 0 |
| 4 | simulate 65 → run scheduler | Ravi: “Reminder 1: …”, reminder_count 1 |
| 5 | simulate 125 → run scheduler (twice) | Exactly one “Reminder 2: …” |
| 6 | simulate 185 → run scheduler | “Final reminder: …”, reminder_count 3 |
| 7 | simulate 245 → run scheduler | TL: “Task Escalation Alert! …” with IST time; escalation_sent_at set |
| 8 | New task, Ravi replies `Done` | “Task completed successfully. Thank you!” |
| 9 | `select status, completed_at from tasks where short_ref='T-000x';` | completed, timestamp |
| 10 | simulate 245 → run scheduler | No message to anyone |
| 11 | `select kind,status from task_notifications …` | escalation absent or cancelled |
| 12 | `cd backend; python -m scripts.send_test_webhook --url <railway-url> --from <TL> --text "TASK @Ravi X" --message-id dup1` twice | One task only |
| 13 | Temporarily remove Ravi from `TEST_ALLOWED_RECIPIENTS`, assign task | notification `failed`, logged in `task_activity_logs`, app keeps running |
| 14 | `TASK @Ravi @Priya Prepare offers` | Two tasks, each person notified |
| 15 | Give Ravi two tasks, he replies `Done` | List “Which task is done?”; pick one → only that one completes |
| 16 | Priya replies `Done T-000x` for Ravi's task | “You can't close …”, task stays pending |
