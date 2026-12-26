"""The 10 escalation / WhatsApp reply scenarios (Dec 2026 brief), end to end against real Postgres.

Org (web fixture): Admin; Mukesh (Manager) <- Arun (TL) <- Ravi, Priya, Karthik.
"""
from __future__ import annotations

from tests.conftest import ADMIN, ARUN, PRIYA, RAVI, post_webhook, requires_db, run_scheduler, sql, text_payload
from tests.test_web import MUKESH, create, h, notif, seeds, set_times, web  # noqa: F401  (fixtures)

pytestmark = requires_db

STAGES = ("assignment", "reminder_1", "reminder_2", "reminder_3")


def bodies(graph, number):
    return [m["text"]["body"] for m in graph.to(number) if m["type"] == "text"]


def walk(web, ref, minutes=(61, 121, 181, 241)):
    """Age the task through each stage and run the scheduler at every step."""
    for m in minutes:
        set_times(ref, created_min_ago=m, start_min_ago=m)
        run_scheduler(web)


def task(ref):
    return sql("select status, progress, started_at, completed_at, escalation_sent_at "
               "from tasks where short_ref = %s", ref)[0]


# 1 + 2 ------------------------------------------------------------ self-created task
def test_1_2_self_created_task_three_reminders_then_escalation(web, seeds, graph):
    post_webhook(web, text_payload(ARUN, "hi"))                     # free-form window, so we can read texts
    graph.sent.clear()
    create(web, ARUN, ARUN, seeds, title="Weekly report")
    walk(web, "T-0001")
    assert [notif("T-0001", k)[0] for k in STAGES] == ["sent"] * 4
    reminders = [b for b in bodies(graph, ARUN) if "Task ID: T-0001" in b and "reminder" in b.lower()
                 and "Escalation Alert" not in b]
    assert len(reminders) == 3
    assert notif("T-0001", "escalation")[:2] == ("sent", ARUN)      # self-assigned: escalates to Arun himself
    [esc] = [b for b in bodies(graph, ARUN) if "Escalation Alert!" in b]
    assert "You have not completed your task despite receiving three reminders." in esc
    assert task("T-0001")[4] is not None
    run_scheduler(web)                                               # idempotent: no second escalation
    assert sql("select count(*) from task_notifications n join tasks t on t.id = n.task_id "
               "where t.short_ref = 'T-0001' and n.kind = 'escalation'")[0][0] == 1


# 3 + 4 ------------------------------------------------------------ manager-assigned task
def test_3_4_manager_assigned_task_three_reminders_then_escalation_to_creator(web, seeds, graph):
    post_webhook(web, text_payload(MUKESH, "hi"))
    create(web, MUKESH, RAVI, seeds)
    walk(web, "T-0001")
    assert [notif("T-0001", k)[0] for k in STAGES] == ["sent"] * 4
    assert notif("T-0001", "escalation")[:2] == ("sent", MUKESH)
    [esc] = [b for b in bodies(graph, MUKESH) if "Escalation Alert!" in b]
    assert "Task ID: T-0001\nAssigned To: Ravi\nCreated By: Mukesh" in esc


# 5 ---------------------------------------------------------------- IN PROGRESS
def test_5_in_progress_reply_updates_status_and_stops_reminders(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    set_times("T-0001", created_min_ago=61, start_min_ago=61)
    run_scheduler(web)                                               # reminder 1 goes out
    post_webhook(web, text_payload(RAVI, "in progress", "wamid.START.1"))
    status, progress, started_at, _, _ = task("T-0001")
    assert (status, progress) == ("pending", "in_progress") and started_at is not None
    ack = bodies(graph, RAVI)[-1]
    assert ack.startswith("Hi Ravi,\n\nYour task status has been successfully updated.")
    assert "Task ID: T-0001\nStatus: In Progress" in ack
    row = web.get("/api/tasks", headers=h(ARUN)).json()["rows"][0]   # dashboard / list reflect it
    assert row["progress"] == "in_progress"
    graph.sent.clear()
    walk(web, "T-0001", (121, 181, 241, 400))
    assert graph.sent == []                                          # In Progress is not Pending: no reminders,
    assert notif("T-0001", "escalation") is None                     # no escalation
    post_webhook(web, text_payload(RAVI, "IN PROGRESS"))             # second time: friendly note
    assert "already In Progress" in bodies(graph, RAVI)[-1] or "already In Progress" in bodies(graph, RAVI)[-1]


def test_5b_in_progress_with_task_id_and_multiple_tasks(web, seeds, graph):
    create(web, ARUN, RAVI, seeds, title="One")
    create(web, ARUN, RAVI, seeds, title="Two")
    graph.sent.clear()
    post_webhook(web, text_payload(RAVI, "IN PROGRESS"))             # two tasks: ask which
    assert task("T-0001")[1] == task("T-0002")[1] == "not_started"
    prompt = graph.to(RAVI)[-1]
    assert prompt["type"] == "interactive"
    rows = prompt["interactive"]["action"]["sections"][0]["rows"]
    assert [r["title"] for r in rows] == ["T-0001", "T-0002"] and rows[0]["id"].startswith("start:")
    post_webhook(web, text_payload(RAVI, "In-Progress t-0002"))      # any case, with Task ID
    assert task("T-0002")[1] == "in_progress" and task("T-0001")[1] == "not_started"
    post_webhook(web, text_payload(RAVI, "in progress T-0099"))      # invalid Task ID
    assert "No task found with Task ID T-0099" in bodies(graph, RAVI)[-1]


# 6 ---------------------------------------------------------------- DONE
def test_6_done_reply_completes_and_notifies(web, seeds, graph):
    create(web, MUKESH, RAVI, seeds)
    post_webhook(web, text_payload(RAVI, "in progress"))
    graph.sent.clear()
    post_webhook(web, text_payload(RAVI, "done", "wamid.DONE.6"))
    status, _, _, completed_at, _ = task("T-0001")
    assert status == "completed" and completed_at is not None
    ack = bodies(graph, RAVI)[-1]
    assert ack.startswith("Hi Ravi,\n\nYour task has been successfully completed.") and "Status: Completed" in ack
    assert graph.to(MUKESH) and graph.to(ARUN)                       # creator + Ravi's TL told
    assert web.get("/api/tasks", headers=h(MUKESH)).json()["rows"][0]["display_status"] == "completed"


# 7 + 8 ------------------------------------------------------------ completed early
def test_7_8_completed_before_deadline_stops_reminders_and_escalation(web, seeds, graph):
    create(web, ARUN, ARUN, seeds, title="Self task")                # self-assigned: escalation would go to Arun
    set_times("T-0001", created_min_ago=61, start_min_ago=61)
    run_scheduler(web)
    post_webhook(web, text_payload(ARUN, "Done"))
    graph.sent.clear()
    walk(web, "T-0001", (121, 181, 241, 600))
    assert graph.sent == [] and notif("T-0001", "escalation") is None
    post_webhook(web, text_payload(ARUN, "Done T-0001"))             # no second completion
    assert "already completed" in bodies(graph, ARUN)[-1]
    post_webhook(web, text_payload(ARUN, "in progress T-0001"))
    assert "already completed" in bodies(graph, ARUN)[-1]


# 9 ---------------------------------------------------------------- unauthorized
def test_9_unauthorized_employee_cannot_update(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    for text in ("DONE T-0001", "IN PROGRESS T-0001"):
        post_webhook(web, text_payload(PRIYA, text))                 # a colleague
        assert task("T-0001")[:2] == ("pending", "not_started")
        assert "can't update T-0001" in bodies(graph, PRIYA)[-1]
    post_webhook(web, text_payload(ARUN, "DONE T-0001"))             # even the creator: WhatsApp is assignee-only
    assert task("T-0001")[0] == "pending"
    r = web.post(f"/api/tasks/{sql('select id from tasks')[0][0]}/status", headers=h(ARUN),
                 json={"status": "completed"})                       # the web app keeps creator/manager rights
    assert r.status_code == 200 and task("T-0001")[0] == "completed"


# 10 --------------------------------------------------------------- duplicate webhook
def test_10_duplicate_webhook_processed_once(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    graph.sent.clear()
    for _ in range(3):
        post_webhook(web, text_payload(RAVI, "in progress", "wamid.DUP.1"))
    for _ in range(3):
        post_webhook(web, text_payload(RAVI, "done", "wamid.DUP.2"))
    assert task("T-0001")[0] == "completed"
    assert len([b for b in bodies(graph, RAVI) if "successfully updated" in b]) == 1
    assert len([b for b in bodies(graph, RAVI) if "successfully completed" in b]) == 1
    assert sql("select count(*) from task_activity_logs l join tasks t on t.id = l.task_id "
               "where t.short_ref = 'T-0001' and l.action = 'task_completed'")[0][0] == 1


# extra ------------------------------------------------------------ help for unknown commands
def test_unknown_command_gets_help(web, seeds, graph):
    post_webhook(web, text_payload(RAVI, "what is this?"))
    body = bodies(graph, RAVI)[-1]
    assert "IN PROGRESS" in body and "DONE" in body
    post_webhook(web, text_payload(ADMIN, "hello"))
    assert "IN PROGRESS" in bodies(graph, ADMIN)[-1]
