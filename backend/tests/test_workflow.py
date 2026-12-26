"""Integration tests: real FastAPI app + real Postgres functions, mocked Meta Graph API.

Covers the 16 required scenarios plus safety cases (numbered in each docstring).
"""
import asyncio

from tests.conftest import (ADMIN_TOKEN, ARUN, PRIYA, RAVI, KARTHIK, PsycopgRpc, age,
                            interactive_payload, post_webhook, requires_db, run_scheduler, sql,
                            status_payload, text_payload)

pytestmark = requires_db


def assign(client, text="TASK @Ravi Create beta report", sender=ARUN, msg_id=None):
    r = post_webhook(client, text_payload(sender, text, msg_id))
    assert r.status_code == 200, r.text


def task_row(ref):
    rows = sql("select status, reminder_count, escalation_sent_at, completed_at, task_text, "
               "completion_message_id from tasks where short_ref = %s", ref)
    return rows[0] if rows else None


def notif_status(ref, kind):
    rows = sql("select n.status from task_notifications n join tasks t on t.id = n.task_id "
               "where t.short_ref = %s and n.kind = %s", ref, kind)
    return rows[0][0] if rows else None


# ---------------------------------------------------------------- 1, 2, 3
def test_01_02_03_tl_creates_task_instant_notification_saved(client, graph):
    """1 TL creates task · 2 assignee notified instantly · 3 task saved in Supabase."""
    assign(client, "Please create beta report @Ravi")
    status, count, esc, done, text, _ = task_row("T-0001")
    assert (status, count, esc, done, text) == ("pending", 0, None, None, "Create beta report")
    assert sql("select a.name, b.name from tasks t join employees a on a.id=t.assigned_to "
               "join employees b on b.id=t.assigned_by")[0] == ("Ravi", "Arun")

    to_ravi = graph.to(RAVI)
    assert len(to_ravi) == 1 and to_ravi[0]["type"] == "template"            # Ravi's window is closed
    assert graph.text_of(to_ravi[0]) == "task_assignment_v2 Ravi | Arun | - | Create beta report | - | T-0001"
    assert notif_status("T-0001", "assignment") == "sent"
    conf = graph.to(ARUN)
    assert len(conf) == 1 and conf[0]["type"] == "text" and "T-0001 → Ravi" in conf[0]["text"]["body"]


# ---------------------------------------------------------------- 4, 5, 6, 7
def test_04_to_07_reminders_and_escalation(client, graph):
    """4/5/6 reminders at 1h/2h/3h (once each) · 7 escalation at 4h to the assigning TL."""
    assign(client)
    graph.sent.clear()

    assert run_scheduler(client).get("sent", 0) == 0                          # too early: nothing
    age(client, "T-0001", 61)
    run_scheduler(client)
    run_scheduler(client)                                                      # second run: no duplicate
    assert [graph.text_of(m) for m in graph.to(RAVI)] == ["task_reminder_v2 1 | Create beta report | T-0001"]
    assert task_row("T-0001")[1] == 1

    age(client, "T-0001", 121)
    run_scheduler(client)
    age(client, "T-0001", 181)
    run_scheduler(client)
    texts = [graph.text_of(m) for m in graph.to(RAVI)]
    assert texts[1] == "task_reminder_v2 2 | Create beta report | T-0001"
    assert texts[2] == "task_final_reminder_v2 Create beta report | T-0001"
    assert task_row("T-0001")[1] == 3 and len(texts) == 3

    age(client, "T-0001", 241)
    run_scheduler(client)
    run_scheduler(client)
    to_arun = graph.to(ARUN)
    assert len(to_arun) == 1 and to_arun[0]["type"] == "text"                # Arun messaged < 24h ago
    body = to_arun[0]["text"]["body"]
    assert body.startswith("Hi Arun,\n\nEscalation Alert!")
    assert "Task: Create beta report\nTask ID: T-0001\nAssigned To: Ravi\nCreated By: Arun" in body
    assert "Current Status: Pending" in body and "Please follow up with the assigned employee" in body
    assert task_row("T-0001")[2] is not None and len(graph.to(RAVI)) == 3


# ---------------------------------------------------------------- 8, 9, 10, 11
def test_08_to_11_done_completes_and_stops_everything(client, graph):
    """8 'Done' reply · 9 status completed · 10 reminders stop · 11 no escalation for completed task."""
    assign(client)
    age(client, "T-0001", 61)
    run_scheduler(client)
    post_webhook(client, text_payload(RAVI, "Done", "wamid.DONE.1"))
    status, _, _, completed_at, _, completion_msg = task_row("T-0001")
    assert status == "completed" and completed_at is not None and completion_msg == "wamid.DONE.1"
    ack = graph.to(RAVI)[-1]
    assert ack["type"] == "text" and ack["text"]["body"].startswith("Hi Ravi,\n\nYour task has been successfully completed.")

    graph.sent.clear()
    for minutes in (121, 181, 241, 400):
        age(client, "T-0001", minutes)
        run_scheduler(client)
    assert graph.sent == []
    assert task_row("T-0001")[2] is None
    assert sql("select count(*) from task_notifications n join tasks t on t.id=n.task_id "
               "where t.short_ref='T-0001' and n.kind in ('reminder_2','reminder_3','escalation') "
               "and n.status in ('sent','sending','queued')")[0][0] == 0


def test_10b_completion_between_claim_and_send_is_not_sent(client, graph):
    """Re-check before send: a task completed after being claimed is skipped."""
    assign(client)
    age(client, "T-0001", 61)
    repo_rpc = PsycopgRpc(sql.__globals__["DB_URL"])
    from app.db import Repository
    repo = Repository(repo_rpc)
    claimed = asyncio.run(repo.claim_due(thresholds={"p_reminder_1_min": 60, "p_reminder_2_min": 120,
                                                     "p_reminder_3_min": 180, "p_escalation_min": 240},
                                         limit=10, lease_seconds=120))
    assert [c["kind"] for c in claimed] == ["reminder_1"]
    post_webhook(client, text_payload(RAVI, "done"))
    assert asyncio.run(repo.still_valid(claimed[0]["id"])) is False


# ---------------------------------------------------------------- 12
def test_12_duplicate_webhooks_create_nothing_twice(client, graph):
    payload = text_payload(ARUN, "TASK @Ravi Create beta report", "wamid.SAME")
    for _ in range(3):
        assert post_webhook(client, payload).status_code == 200
    assert sql("select count(*) from tasks")[0][0] == 1
    assert len(graph.to(RAVI)) == 1 and len(graph.to(ARUN)) == 1
    assert sql("select count(*) from whatsapp_messages where direction='inbound'")[0][0] == 1


# ---------------------------------------------------------------- 13
def test_13_send_failures_retry_then_fail_without_blocking(client, graph):
    graph.fail_next(RAVI, status=500, times=1)                    # temporary failure on assignment
    assign(client)
    assert notif_status("T-0001", "assignment") == "queued"
    run_scheduler(client)                                         # retried (backoff 0 in tests)
    assert notif_status("T-0001", "assignment") == "sent"

    graph.fail_next(RAVI, status=400, code=131030, times=1)       # permanent: not in allowlist
    age(client, "T-0001", 61)
    run_scheduler(client)
    assert notif_status("T-0001", "reminder_1") == "failed"
    age(client, "T-0001", 121)
    run_scheduler(client)
    assert notif_status("T-0001", "reminder_2") == "sent"         # later stage still goes out
    assert sql("select count(*) from task_activity_logs where action='notification_failed'")[0][0] == 1


def test_13b_max_attempts_then_failed(make_client, graph):
    client = make_client(max_send_attempts=2)
    graph.fail_next(RAVI, status=503, times=5)
    assign(client)
    run_scheduler(client)
    assert notif_status("T-0001", "assignment") == "failed"


# ---------------------------------------------------------------- 14
def test_14_multiple_employees_get_their_own_tasks(client, graph):
    assign(client, "@Ravi @Priya prepare Swiggy offers")
    assign(client, "TASK @Karthik Update Zomato menu")
    rows = sql("select t.short_ref, e.name, t.task_text from tasks t join employees e on e.id=t.assigned_to "
               "order by t.short_ref")
    assert rows == [("T-0001", "Ravi", "Prepare Swiggy offers"), ("T-0002", "Priya", "Prepare Swiggy offers"),
                    ("T-0003", "Karthik", "Update Zomato menu")]
    assert len(graph.to(RAVI)) == len(graph.to(PRIYA)) == len(graph.to(KARTHIK)) == 1
    post_webhook(client, text_payload(PRIYA, "done"))
    assert task_row("T-0002")[0] == "completed" and task_row("T-0001")[0] == "pending"


# ---------------------------------------------------------------- 15
def test_15_one_employee_multiple_pending_tasks(client, graph):
    assign(client, "TASK @Ravi Create beta report")
    assign(client, "TASK @Ravi Send payout sheet")
    graph.sent.clear()
    post_webhook(client, text_payload(RAVI, "Done"))
    assert task_row("T-0001")[0] == task_row("T-0002")[0] == "pending"        # nothing auto-completed
    prompt = graph.to(RAVI)[-1]
    assert prompt["type"] == "interactive"
    rows = prompt["interactive"]["action"]["sections"][0]["rows"]
    assert [r["title"] for r in rows] == ["T-0001", "T-0002"]

    post_webhook(client, interactive_payload(RAVI, rows[1]["id"], "T-0002"))   # tap a list row
    assert task_row("T-0002")[0] == "completed" and task_row("T-0001")[0] == "pending"
    post_webhook(client, text_payload(RAVI, "Done T-0001"))                    # or reply with the Ref
    assert task_row("T-0001")[0] == "completed"


# ---------------------------------------------------------------- 16
def test_16_unauthorized_completion_and_assignment_rejected(client, graph):
    assign(client)
    post_webhook(client, text_payload(PRIYA, "Done T-0001"))
    assert task_row("T-0001")[0] == "pending"
    assert "can't update T-0001" in graph.to(PRIYA)[-1]["text"]["body"]
    post_webhook(client, text_payload(PRIYA, "TASK @Ravi do my work"))
    assert sql("select count(*) from tasks")[0][0] == 1
    assert "Only team leaders" in graph.to(PRIYA)[-1]["text"]["body"]
    post_webhook(client, text_payload(ARUN, "done T-0001"))                    # WhatsApp: assignee only
    assert task_row("T-0001")[0] == "pending"
    post_webhook(client, text_payload(RAVI, "done T-0001"))
    assert task_row("T-0001")[0] == "completed"


# ---------------------------------------------------------------- safety & edge cases
def test_catch_up_after_downtime_sends_only_latest_stage(client, graph):
    assign(client)
    graph.sent.clear()
    age(client, "T-0001", 250)                                    # server was down for 4h+
    run_scheduler(client)
    assert [m["to"] for m in graph.sent] == [ARUN]                # only the escalation
    assert [notif_status("T-0001", k) for k in ("reminder_1", "reminder_2", "reminder_3")] == ["skipped"] * 3


def test_overlapping_scheduler_runs_never_double_claim(client):
    for i in range(6):
        assign(client, f"TASK @Ravi Job number {i}")
    for i in range(1, 7):
        age(client, f"T-{i:04d}", 61)
    from app.db import Repository
    th = {"p_reminder_1_min": 60, "p_reminder_2_min": 120, "p_reminder_3_min": 180, "p_escalation_min": 240}

    async def both():
        r1, r2 = Repository(PsycopgRpc(sql.__globals__["DB_URL"])), Repository(PsycopgRpc(sql.__globals__["DB_URL"]))
        return await asyncio.gather(r1.claim_due(thresholds=th, limit=50, lease_seconds=120),
                                    r2.claim_due(thresholds=th, limit=50, lease_seconds=120))
    a, b = asyncio.run(both())
    ids = [n["id"] for n in a] + [n["id"] for n in b]
    assert len(ids) == 6 and len(set(ids)) == 6


def test_delivery_status_webhooks_update_notifications(client, graph):
    assign(client)
    wa_id = graph.to(RAVI)[0]["wa_id"]
    post_webhook(client, status_payload(wa_id, "delivered"))
    post_webhook(client, status_payload(wa_id, "read"))
    post_webhook(client, status_payload(wa_id, "delivered"))      # out-of-order: must not go backwards
    assert notif_status("T-0001", "assignment") == "read"


def test_unknown_sender_ignored_and_logged(client, graph):
    post_webhook(client, text_payload("919999999999", "TASK @Ravi hack"))
    assert graph.sent == [] and sql("select count(*) from tasks")[0][0] == 0
    assert sql("select processed_status from whatsapp_messages")[0][0] == "ignored"
    assert sql("select count(*) from task_activity_logs where action='unknown_sender_ignored'")[0][0] == 1


def test_unknown_employee_reply(client, graph):
    assign(client, "TASK @Suresh fix printer")
    assert sql("select count(*) from tasks")[0][0] == 0
    assert "couldn't find @Suresh" in graph.to(ARUN)[-1]["text"]["body"]


def test_reminders_use_free_form_inside_window(client, graph):
    assign(client)
    post_webhook(client, text_payload(RAVI, "ok noted"))          # Ravi opens his 24h window
    age(client, "T-0001", 61)
    run_scheduler(client)
    last = graph.to(RAVI)[-1]
    assert last["type"] == "text" and last["text"]["body"].startswith("Hi Ravi,\n\nReminder: your task is still pending.")


def test_test_allowlist_blocks_other_numbers(make_client, graph):
    client = make_client(test_allowed_recipients=ARUN)            # Ravi not allowed
    assign(client)
    assert graph.to(RAVI) == [] and notif_status("T-0001", "assignment") == "failed"


def test_time_scale_accelerates_workflow(make_client, graph):
    client = make_client(time_scale=60)                           # 1h of workflow = 1 minute
    assign(client)
    age(client, "T-0001", 2)
    run_scheduler(client)
    assert notif_status("T-0001", "reminder_2") == "sent"


def test_webhook_security_and_endpoints(client):
    assert client.get("/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "verify-me",
                                          "hub.challenge": "42"}).text == "42"
    assert client.get("/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "x",
                                          "hub.challenge": "42"}).status_code == 403
    assert post_webhook(client, text_payload(ARUN, "hi"), secret="wrong").status_code == 401
    assert client.post("/trigger-reminders").status_code == 401
    assert client.post("/trigger-reminders", headers={"X-Cron-Secret": "nope"}).status_code == 401
    assert client.get("/health/ready").json()["database"] == "ok"


def test_admin_disabled_in_production(make_client):
    client = make_client(app_env="production")
    r = client.post("/admin/simulate-age", json={"ref": "T-0001", "minutes": 5},
                    headers={"X-Admin-Token": ADMIN_TOKEN})
    assert r.status_code == 404


def test_database_refuses_simulation_when_marked_production(client):
    assign(client)
    sql("update app_settings set value='production' where key='environment'")
    try:
        sql("select public.simulate_task_age('T-0001', 100)")
        raise AssertionError("simulation should be refused")
    except Exception as exc:
        assert "disabled" in str(exc)


def test_admin_inbound_text_endpoint(client, graph):
    r = client.post("/admin/inbound-text", json={"from_number": ARUN, "text": "TASK @Ravi Check stock"},
                    headers={"X-Admin-Token": ADMIN_TOKEN})
    assert r.status_code == 200 and task_row("T-0001")[4] == "Check stock"
    pending = client.get("/admin/pending", headers={"X-Admin-Token": ADMIN_TOKEN}).json()
    assert pending[0]["short_ref"] == "T-0001" and pending[0]["next_stage"] == "reminder 1 at 1h"


# ---------------------------------------------------------------- group access control (Phase 1)
GROUP_OK, GROUP_OFF, GROUP_UNKNOWN = "120363000000000001@g.us", "120363000000000002@g.us", "120363999999999999@g.us"


def add_groups():
    sql("insert into authorized_groups (whatsapp_group_id, group_name, tasks_enabled) values "
        "(%s, 'Foresight Ops', true), (%s, 'Restaurant A', false)", GROUP_OK, GROUP_OFF)


def test_group_message_ignored_when_groups_disabled(client, graph):
    add_groups()
    post_webhook(client, text_payload(ARUN, "TASK @Ravi Create beta report", group_id=GROUP_OK))
    assert sql("select count(*) from tasks")[0][0] == 0 and graph.sent == []


def test_group_task_created_only_in_authorized_group(make_client, graph):
    client = make_client(groups_enabled=True)
    add_groups()
    post_webhook(client, text_payload(ARUN, "@Ravi\nTask: Create all brands daily reports", group_id=GROUP_OK))
    status, _, _, _, text, _ = task_row("T-0001")
    assert status == "pending" and text == "Create all brands daily reports"
    assert sql("select channel, group_id from tasks")[0] == ("group", GROUP_OK)
    assert len(graph.to(RAVI)) == 1                                  # instant DM to the assignee
    confirm = graph.to(GROUP_OK)[-1]                                 # confirmation goes back to the group
    assert confirm["recipient_type"] == "group" and "T-0001" in confirm["text"]["body"]


def test_group_with_tasks_disabled_or_unknown_is_rejected_and_logged(make_client, graph):
    client = make_client(groups_enabled=True)
    add_groups()
    post_webhook(client, text_payload(ARUN, "TASK @Ravi Restaurant request", group_id=GROUP_OFF))
    post_webhook(client, text_payload(ARUN, "TASK @Ravi Other group request", group_id=GROUP_UNKNOWN))
    assert sql("select count(*) from tasks")[0][0] == 0 and graph.sent == []
    assert sql("select count(*) from task_activity_logs where action='group_rejected_not_authorized'")[0][0] == 2
    assert {r[0] for r in sql("select processed_status from whatsapp_messages")} == {"ignored"}


def test_done_in_unauthorized_group_does_not_complete(make_client, graph):
    client = make_client(groups_enabled=True)
    add_groups()
    assign(client)                                                    # created by direct message
    post_webhook(client, text_payload(RAVI, "Done", group_id=GROUP_OFF))
    assert task_row("T-0001")[0] == "pending"
    post_webhook(client, text_payload(RAVI, "Done", group_id=GROUP_OK))
    assert task_row("T-0001")[0] == "completed"


def test_direct_messages_still_work_with_groups_enabled(make_client, graph):
    client = make_client(groups_enabled=True)
    assign(client)
    assert task_row("T-0001")[0] == "pending"


# ---------------------------------------------------------------- restart recovery
def test_stuck_inbound_message_is_recovered_by_scheduler(client, graph):
    """A message saved as 'received' but never processed (app restarted) is processed on the next run."""
    import json
    raw = {"id": "wamid.IN.stuck1", "from": ARUN, "timestamp": "1796300000", "type": "text",
           "text": {"body": "TASK @Ravi Create beta report"}}
    sql("insert into whatsapp_messages (wa_message_id, direction, from_number, type, body, raw_payload, "
        "processed_status, created_at) values ('wamid.IN.stuck1', 'inbound', %s, 'text', %s, %s::jsonb, "
        "'received', now() - interval '10 minutes')", ARUN, raw["text"]["body"], json.dumps(raw))
    result = run_scheduler(client)
    assert result["recovered_messages"] == 1
    assert task_row("T-0001")[4] == "Create beta report"
    assert sql("select processed_status from whatsapp_messages where wa_message_id='wamid.IN.stuck1'")[0][0] == "processed"
    run_scheduler(client)                                              # nothing recovered twice
    assert sql("select count(*) from tasks")[0][0] == 1


def test_fresh_unprocessed_message_is_not_taken_early(client):
    sql("insert into whatsapp_messages (wa_message_id, direction, from_number, type, body, raw_payload, "
        "processed_status) values ('wamid.IN.fresh', 'inbound', %s, 'text', 'x', '{}'::jsonb, 'received')", ARUN)
    assert run_scheduler(client)["recovered_messages"] == 0


# ---------------------------------------------------------------- production hardening
def test_api_docs_hidden_in_production(make_client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    client = make_client(app_env="production")
    assert client.get("/docs").status_code == 404 and client.get("/openapi.json").status_code == 404
