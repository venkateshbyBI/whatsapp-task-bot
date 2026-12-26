"""Web app API: login, roles and reporting lines, task creation, start-time reminders, escalation,
completion, overdue, dashboard, reports, monitoring and row-level security.

Real Postgres with every migration; only Meta's Graph API and Supabase Auth are faked.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from tests.conftest import (ADMIN, ARUN, KARTHIK, PRIYA, RAVI, post_webhook, requires_db, run_scheduler, sql,
                            text_payload)

pytestmark = requires_db

MUKESH = "919800000006"
ALL = ",".join([ARUN, ADMIN, RAVI, PRIYA, KARTHIK, MUKESH])
EMAILS = {ADMIN: "admin@fc.test", ARUN: "arun@fc.test", RAVI: "ravi@fc.test", PRIYA: "priya@fc.test",
          KARTHIK: "karthik@fc.test", MUKESH: "mukesh@fc.test"}


def now() -> datetime:
    return datetime.now(timezone.utc)


def h(number: str) -> dict:
    return {"Authorization": f"Bearer tok:{EMAILS[number]}"}


def emp_id(number: str) -> str:
    return str(sql("select id from employees where whatsapp_number = %s", number)[0][0])


@pytest.fixture
def web(make_client):
    """Org: Admin; Mukesh (Manager) <- Arun (TL) <- Ravi, Priya, Karthik. Everyone has a login email."""
    client = make_client(test_allowed_recipients=ALL)
    sql("update employees set email = %s where whatsapp_number = %s", EMAILS[ADMIN], ADMIN)
    r = client.post("/api/employees", headers=h(ADMIN), json={
        "name": "Mukesh", "whatsapp_number": MUKESH, "email": EMAILS[MUKESH], "role": "manager",
        "reports_to": emp_id(ADMIN)})
    assert r.status_code == 201, r.text
    for number, name, role, boss in ((ARUN, "Arun", "team_leader", MUKESH), (RAVI, "Ravi", "employee", ARUN),
                                     (PRIYA, "Priya", "employee", ARUN), (KARTHIK, "Karthik", "employee", ARUN)):
        r = client.put(f"/api/employees/{emp_id(number)}", headers=h(ADMIN), json={
            "name": name, "whatsapp_number": number, "email": EMAILS[number], "role": role,
            "reports_to": emp_id(boss)})
        assert r.status_code == 200, r.text
    return client


@pytest.fixture
def seeds(web):
    r = web.post("/api/clients", headers=h(ADMIN), json={"name": "Seeds Lifestyle", "contact_person": "Ops"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def create(client, by: str, to: str, client_id: str, title: str = "Create Beta Report", start=None,
           due=None, priority: str = "high", request_id: str | None = None, expect: int = 201) -> dict:
    body = {"client_id": client_id, "assignee_id": emp_id(to), "title": title,
            "description": "Use the December numbers", "priority": priority,
            "due_at": (due or now() + timedelta(hours=8)).isoformat()}
    if start is not None:
        body["start_at"] = start.isoformat()
    if request_id:
        body["request_id"] = request_id
    r = client.post("/api/tasks", headers=h(by), json=body)
    assert r.status_code == expect, r.text
    return r.json()


def set_times(ref: str, *, created_min_ago: int, start_min_ago: int):
    # Reminders count from the deadline (013), so the deadline moves with the start time here.
    sql("update tasks set created_at = now() - make_interval(mins => %s), "
        "start_at = now() - make_interval(mins => %s), due_at = now() - make_interval(mins => %s) "
        "where short_ref = %s", created_min_ago, start_min_ago, start_min_ago, ref)


def notif(ref: str, kind: str):
    rows = sql("select n.status, e.whatsapp_number, n.last_error from task_notifications n join tasks t on t.id = n.task_id "
               "left join employees e on e.id = n.recipient_id where t.short_ref = %s and n.kind = %s", ref, kind)
    return rows[0] if rows else None


# ---------------------------------------------------------------- login
def test_login_required_and_linking_by_email(web):
    assert web.get("/api/me").status_code == 401
    assert web.get("/api/me", headers={"Authorization": "Bearer junk"}).status_code == 401
    r = web.get("/api/me", headers={"Authorization": "Bearer tok:stranger@fc.test"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "no_employee"

    me = web.get("/api/me", headers=h(RAVI)).json()          # first login links by email
    assert me["name"] == "Ravi" and me["role_label"] == "User" and me["permissions"]["assign_to_others"] is False
    assert sql("select auth_user_id is not null from employees where whatsapp_number = %s", RAVI)[0][0]

    sql("update employees set is_active = false where whatsapp_number = %s", KARTHIK)
    assert web.get("/api/me", headers=h(KARTHIK)).json()["detail"]["code"] == "inactive"
    assert web.get("/api/public-config").json()["org_name"] == "Foresight Consulting"


def test_admin_creates_login_and_validations(web, fake_auth):
    r = web.post(f"/api/employees/{emp_id(PRIYA)}/login", headers=h(ADMIN), json={"password": "Welcome@123"})
    assert r.status_code == 200 and fake_auth.passwords[EMAILS[PRIYA]] == "Welcome@123"
    assert web.post(f"/api/employees/{emp_id(PRIYA)}/login", headers=h(ARUN),
                    json={"password": "Welcome@123"}).status_code == 403          # only Admin
    # reporting loop: Mukesh cannot report to Ravi (Ravi is below Mukesh)
    r = web.put(f"/api/employees/{emp_id(MUKESH)}", headers=h(ADMIN), json={
        "name": "Mukesh", "whatsapp_number": MUKESH, "email": EMAILS[MUKESH], "role": "manager",
        "reports_to": emp_id(RAVI)})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "reporting_cycle"
    r = web.post("/api/employees", headers=h(ADMIN), json={"name": "Copy", "whatsapp_number": RAVI})
    assert r.status_code == 409                                                   # number already used
    r = web.put(f"/api/employees/{emp_id(ADMIN)}", headers=h(ADMIN), json={
        "name": "Admin", "whatsapp_number": ADMIN, "email": EMAILS[ADMIN], "role": "employee"})
    assert r.json()["detail"]["code"] == "cannot_demote_self"
    assert web.post("/api/clients", headers=h(MUKESH), json={"name": "X"}).status_code == 403


# ---------------------------------------------------------------- roles and hierarchy
def test_who_can_assign_to_whom(web, seeds):
    names = lambda n: sorted(e["name"] for e in web.get("/api/assignable", headers=h(n)).json())
    assert names(ADMIN) == ["Admin", "Arun", "Karthik", "Mukesh", "Priya", "Ravi"]
    assert names(MUKESH) == ["Arun", "Karthik", "Mukesh", "Priya", "Ravi"]
    assert names(ARUN) == ["Arun", "Karthik", "Priya", "Ravi"]
    assert names(RAVI) == ["Ravi"]

    create(web, RAVI, RAVI, seeds, "My personal task")                    # User -> self
    r = create(web, RAVI, PRIYA, seeds, expect=403)                       # User -> colleague
    assert r["detail"]["code"] == "not_allowed_to_assign"
    create(web, ARUN, MUKESH, seeds, expect=403)                          # TL -> own manager
    create(web, MUKESH, RAVI, seeds)                                      # Manager -> TL's user
    create(web, ADMIN, MUKESH, seeds)                                     # Admin -> anyone
    assert sql("select count(*) from task_activity_logs where action = 'assignment_rejected_unauthorized'")[0][0] == 2


def test_visibility_follows_reporting_line(web, seeds):
    t = create(web, ARUN, RAVI, seeds)["task"]
    for who, visible in ((RAVI, True), (ARUN, True), (MUKESH, True), (ADMIN, True), (PRIYA, False)):
        assert (web.get(f"/api/tasks/{t['id']}", headers=h(who)).status_code == 200) is visible, who
        assert (web.get("/api/tasks", headers=h(who)).json()["total"] == 1) is visible, who
    assert web.post(f"/api/tasks/{t['id']}/status", headers=h(PRIYA), json={"status": "completed"}).status_code == 404


# ---------------------------------------------------------------- create + instant notification
def test_create_task_saves_fields_and_notifies_instantly(web, seeds, graph):
    start = now() - timedelta(minutes=5)
    due = now() + timedelta(hours=6)
    res = create(web, ADMIN, RAVI, seeds, start=start, due=due, request_id="form-1")
    t = res["task"]
    assert res["whatsapp"] == "sent" and t["short_ref"] == "T-0001" and t["channel"] == "web"
    assert (t["title"], t["priority"], t["progress"], t["client"]["name"]) == \
           ("Create Beta Report", "high", "not_started", "Seeds Lifestyle")
    assert t["assigner"]["name"] == "Admin" and t["assignee"]["name"] == "Ravi"

    msg = graph.to(RAVI)[-1]
    assert msg["type"] == "template" and msg["template"]["name"] == "task_assignment_v2"   # Ravi's window is closed
    params = [p["text"] for p in msg["template"]["components"][0]["parameters"]]
    assert params[:4] == ["Ravi", "Admin", "Seeds Lifestyle", "Create Beta Report"] and params[5] == "T-0001"

    again = create(web, ADMIN, RAVI, seeds, request_id="form-1")              # double click
    assert again["duplicate"] is True and sql("select count(*) from tasks")[0][0] == 1
    assert len(graph.to(RAVI)) == 1

    bad = create(web, ADMIN, RAVI, seeds, start=now(), due=now() - timedelta(hours=1), expect=400)
    assert bad["detail"]["code"] == "due_before_start"
    web.put(f"/api/clients/{seeds}", headers=h(ADMIN), json={"name": "Seeds Lifestyle", "is_active": False})
    assert create(web, ADMIN, RAVI, seeds, expect=400)["detail"]["code"] == "invalid_client"


def test_free_form_assignment_text_inside_window(web, seeds, graph):
    post_webhook(web, text_payload(RAVI, "hi"))                               # Ravi opens his 24h window
    create(web, ARUN, RAVI, seeds, due=datetime(2030, 12, 21, 11, 30, tzinfo=timezone.utc))
    body = graph.to(RAVI)[-1]["text"]["body"]
    assert body.startswith("Hi Ravi,\n\nArun has assigned a new task to you.")
    assert "Client: Seeds Lifestyle\nTask: Create Beta Report" in body
    assert "Task ID: T-0001\nPriority: High\n" in body and "Deadline: 21-12-2030 05:00 PM\nStatus: Pending" in body


# ---------------------------------------------------------------- reminders from the start time
def test_reminders_count_from_start_time(web, seeds, graph):
    create(web, ARUN, RAVI, seeds, start=now() + timedelta(hours=2), due=now() + timedelta(hours=9))
    set_times("T-0001", created_min_ago=300, start_min_ago=-60)               # created 5h ago, starts in 1h
    run_scheduler(web)
    assert notif("T-0001", "reminder_1") is None and notif("T-0001", "escalation") is None

    set_times("T-0001", created_min_ago=300, start_min_ago=30)                # started 30 min ago
    run_scheduler(web)
    assert notif("T-0001", "reminder_1") is None

    set_times("T-0001", created_min_ago=300, start_min_ago=61)
    run_scheduler(web)
    run_scheduler(web)
    assert notif("T-0001", "reminder_1")[0] == "sent" and notif("T-0001", "reminder_2") is None
    row = sql("select reminder_count, last_reminder_at is not null from tasks where short_ref = 'T-0001'")[0]
    assert row == (1, True)

    # Never before creation: a task back-dated to start 5h ago is not escalated the moment it is created.
    create(web, ARUN, PRIYA, seeds, title="Back-dated", start=now() - timedelta(hours=5))
    run_scheduler(web)
    assert notif("T-0002", "escalation") is None and notif("T-0002", "reminder_1") is None


def test_escalation_goes_to_creator_with_status(web, seeds, graph):
    post_webhook(web, text_payload(MUKESH, "hi"))                             # free-form so we can read it
    create(web, MUKESH, RAVI, seeds)
    set_times("T-0001", created_min_ago=241, start_min_ago=241)
    run_scheduler(web)
    run_scheduler(web)
    esc = [m for m in graph.to(MUKESH) if m["type"] == "text" and "Escalation Alert!" in m["text"]["body"]]
    assert len(esc) == 1
    assert any("Task assigned to Ravi" in m["text"]["body"] for m in graph.to(MUKESH))   # assigner confirmation
    body = esc[0]["text"]["body"]
    assert body.startswith("Hi Mukesh,\n\nEscalation Alert!\n\nRavi has not completed the assigned task despite "
                           "receiving three reminders. Please connect with Ravi, understand the reason for the delay, "
                           "discuss any blockers, and help them resolve the issue so the task can be completed.")
    assert "Client: Seeds Lifestyle" in body and "Assigned To: Ravi\nCreated By: Mukesh" in body
    assert "Current Status: Pending (Overdue)" in body
    assert [notif("T-0001", k)[0] for k in ("reminder_1", "reminder_2", "reminder_3")] == ["skipped"] * 3
    row = web.get("/api/tasks", headers=h(MUKESH)).json()["rows"][0]
    assert row["escalation_count"] == 1 and row["last_escalation_at"] is not None


def test_self_assigned_task_escalates_to_self(web, seeds, graph):
    create(web, RAVI, RAVI, seeds, title="Personal")
    create(web, ARUN, ARUN, seeds, title="TL personal")
    create(web, ADMIN, ADMIN, seeds, title="Admin personal")
    for ref in ("T-0001", "T-0002", "T-0003"):
        set_times(ref, created_min_ago=245, start_min_ago=245)
    run_scheduler(web)
    assert notif("T-0001", "escalation")[:2] == ("sent", RAVI)                # A -> A escalates to A
    assert notif("T-0002", "escalation")[:2] == ("sent", ARUN)
    assert notif("T-0003", "escalation")[:2] == ("sent", ADMIN)


def test_inactive_creator_escalates_up_the_reporting_line(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    sql("update employees set is_active = false where whatsapp_number = %s", ARUN)
    set_times("T-0001", created_min_ago=245, start_min_ago=245)
    run_scheduler(web)
    assert notif("T-0001", "escalation")[:2] == ("sent", MUKESH)              # creator gone: Arun's manager


def test_reminders_wait_for_the_deadline(web, seeds, graph):
    create(web, ARUN, RAVI, seeds, start=now() - timedelta(hours=5), due=now() + timedelta(hours=2))
    run_scheduler(web)
    assert notif("T-0001", "reminder_1") is None                             # 5 h after start, before deadline
    sql("update tasks set due_at = now() - interval '61 minutes' where short_ref = 'T-0001'")
    run_scheduler(web)
    assert notif("T-0001", "reminder_1")[0] == "sent" and notif("T-0001", "reminder_2") is None


# ---------------------------------------------------------------- status and completion
def test_web_completion_stops_everything_without_whatsapp_ack(web, seeds, graph):
    t = create(web, ARUN, RAVI, seeds)["task"]
    set_times("T-0001", created_min_ago=61, start_min_ago=61)
    run_scheduler(web)
    graph.sent.clear()

    r = web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "completed"})
    assert r.status_code == 200 and r.json()["status"] == "completed" and r.json()["completed_at"]
    assert [m["to"] for m in graph.sent] == [ARUN]                            # creator (also Ravi's TL) told once
    assert web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "in_progress"}).status_code == 409
    graph.sent.clear()
    set_times("T-0001", created_min_ago=400, start_min_ago=400)
    run_scheduler(web)
    assert graph.sent == []                                                   # no reminder, no escalation, no ack
    detail = web.get(f"/api/tasks/{t['id']}", headers=h(ARUN)).json()
    actions = [a["action"] for a in detail["activity"]]
    assert "task_completed" in actions and detail["activity"][-1]["metadata"].get("source") in (None, "web")
    done = next(a for a in detail["activity"] if a["action"] == "task_completed")
    assert done["metadata"]["source"] == "web" and done["actor"]["name"] == "Ravi"


def test_whatsapp_done_still_closes_web_task(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    post_webhook(web, text_payload(RAVI, "Done"))
    assert sql("select status from tasks where short_ref = 'T-0001'")[0][0] == "completed"
    assert graph.to(RAVI)[-1]["text"]["body"].startswith("Hi Ravi,\n\nYour task has been successfully completed.")


def test_status_changes_are_logged(web, seeds):
    t = create(web, ARUN, RAVI, seeds)["task"]
    web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "in_progress"})
    web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "in_progress"})   # no-op
    acts = [(a["action"], a["metadata"]) for a in web.get(f"/api/tasks/{t['id']}", headers=h(RAVI)).json()["activity"]]
    assert acts.count(("status_changed", {"from": "not_started", "to": "in_progress", "source": "web"})) == 1
    assert sql("select started_at is not null from tasks where short_ref = 'T-0001'")[0][0]


def test_cancel_and_edit_permissions(web, seeds, graph):
    t = create(web, ARUN, RAVI, seeds, due=now() - timedelta(minutes=1), start=now() - timedelta(hours=1))["task"]
    run_scheduler(web)
    assert sql("select overdue_at is not null from tasks where short_ref = 'T-0001'")[0][0]
    assert web.patch(f"/api/tasks/{t['id']}", headers=h(RAVI), json={"priority": "low"}).status_code == 403
    r = web.patch(f"/api/tasks/{t['id']}", headers=h(ARUN),
                  json={"priority": "urgent", "due_at": (now() + timedelta(days=1)).isoformat()})
    assert r.status_code == 200 and r.json()["priority"] == "urgent" and r.json()["overdue_at"] is None
    assert web.post(f"/api/tasks/{t['id']}/cancel", headers=h(RAVI), json={}).status_code == 403
    r = web.post(f"/api/tasks/{t['id']}/cancel", headers=h(ARUN), json={"reason": "Duplicate"})
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    set_times("T-0001", created_min_ago=300, start_min_ago=300)
    graph.sent.clear()
    run_scheduler(web)
    assert graph.sent == []


# ---------------------------------------------------------------- overdue, dashboard, reports, monitoring
def test_overdue_is_separate_from_escalation(web, seeds):
    create(web, ARUN, RAVI, seeds, start=now() - timedelta(minutes=30), due=now() - timedelta(minutes=10))
    run_scheduler(web)
    run_scheduler(web)
    row = web.get("/api/tasks", headers=h(ARUN)).json()["rows"][0]
    assert row["display_status"] == "overdue" and row["overdue_at"] is not None
    assert notif("T-0001", "escalation") is None                              # only 30 min since start
    assert sql("select count(*) from task_activity_logs where action = 'task_overdue'")[0][0] == 1
    assert web.get("/api/tasks?status=overdue", headers=h(ARUN)).json()["total"] == 1
    assert web.get("/api/tasks?overdue=true", headers=h(RAVI)).json()["total"] == 1


def test_dashboard_counts_without_double_counting(web, seeds):
    a = create(web, ARUN, RAVI, seeds, "A")["task"]
    b = create(web, ARUN, PRIYA, seeds, "B")["task"]
    c = create(web, ARUN, KARTHIK, seeds, "C")["task"]
    create(web, ARUN, RAVI, seeds, "D", start=now() - timedelta(hours=2), due=now() - timedelta(hours=1))
    e = create(web, ARUN, PRIYA, seeds, "E")["task"]
    web.post(f"/api/tasks/{a['id']}/status", headers=h(RAVI), json={"status": "in_progress"})
    web.post(f"/api/tasks/{b['id']}/status", headers=h(PRIYA), json={"status": "completed"})
    web.post(f"/api/tasks/{e['id']}/cancel", headers=h(ARUN), json={})
    k = web.get("/api/dashboard", headers=h(ARUN)).json()
    assert (k["total"], k["completed"], k["pending"], k["cancelled"]) == (5, 1, 3, 1)
    assert k["not_started"] + k["in_progress"] == k["pending"] and k["in_progress"] == 1
    assert k["overdue"] == 1
    assert web.get("/api/dashboard", headers=h(RAVI)).json()["total"] == 2   # Ravi sees only his own
    assert c["id"]


def test_reports_and_exports(web, seeds):
    other = web.post("/api/clients", headers=h(ADMIN), json={"name": "Kampot"}).json()["id"]
    t1 = create(web, ARUN, RAVI, seeds, "A")["task"]
    create(web, ARUN, PRIYA, seeds, "B")
    create(web, MUKESH, ARUN, other, "C")
    web.post(f"/api/tasks/{t1['id']}/status", headers=h(RAVI), json={"status": "completed"})

    by_client = {r["label"]: r for r in web.get("/api/reports?group=client", headers=h(ADMIN)).json()["rows"]}
    assert by_client["Seeds Lifestyle"]["total"] == 2 and by_client["Seeds Lifestyle"]["completed"] == 1
    assert by_client["Seeds Lifestyle"]["completion_rate"] == 50.0 and by_client["Kampot"]["total"] == 1
    by_mgr = {r["label"]: r["total"] for r in web.get("/api/reports?group=manager", headers=h(ADMIN)).json()["rows"]}
    assert by_mgr == {"Mukesh": 3}                                            # Arun's team rolls up to Mukesh
    by_tl = {r["label"]: r["total"] for r in web.get("/api/reports?group=team_leader", headers=h(ADMIN)).json()["rows"]}
    assert by_tl == {"Arun": 3}
    by_emp = {r["label"]: r["total"] for r in web.get("/api/reports?group=employee", headers=h(ARUN)).json()["rows"]}
    assert by_emp == {"Arun": 1, "Priya": 1, "Ravi": 1}
    day = web.get("/api/reports?group=day", headers=h(ADMIN)).json()["rows"]
    assert len(day) == 1 and day[0]["total"] == 3

    csv = web.get("/api/reports/export.csv?group=client", headers=h(ADMIN))
    assert csv.status_code == 200 and "Seeds Lifestyle,2,1,1" in csv.text
    tasks_csv = web.get("/api/tasks/export.csv", headers=h(ADMIN)).text
    assert tasks_csv.count("\n") == 4 and "Task ID,Client,Title" in tasks_csv
    today = now().astimezone().date().isoformat()
    assert web.get(f"/api/tasks?date_from=2000-01-01&date_to={today}", headers=h(ADMIN)).json()["total"] >= 0
    assert web.get("/api/tasks?date_to=2000-01-01", headers=h(ADMIN)).json()["total"] == 0


def test_monitoring_lists_reminders_and_escalations(web, seeds):
    create(web, ARUN, RAVI, seeds)
    set_times("T-0001", created_min_ago=61, start_min_ago=61)
    run_scheduler(web)
    rows = web.get("/api/notifications?kind=reminder", headers=h(ARUN)).json()["rows"]
    assert [(r["kind"], r["status"], r["recipient"]["name"]) for r in rows] == [("reminder_1", "sent", "Ravi")]
    assert rows[0]["wa_message_id"]
    assert web.get("/api/notifications?kind=reminder", headers=h(PRIYA)).json()["total"] == 0
    detail = web.get(f"/api/tasks/{rows[0]['task']['id']}", headers=h(ARUN)).json()
    assert [n["kind"] for n in detail["notifications"]] == ["assignment", "assignment_confirmation", "reminder_1"]
    assert any(m["direction"] == "outbound" for m in detail["messages"])


# ---------------------------------------------------------------- database-level security (RLS)
def test_row_level_security_for_logged_in_users(web, seeds):
    create(web, ARUN, RAVI, seeds, "Ravi task")
    create(web, ARUN, PRIYA, seeds, "Priya task")
    for n in (RAVI, ARUN, PRIYA):
        web.get("/api/me", headers=h(n))                                      # link logins

    import psycopg
    from tests.conftest import DB_URL

    def as_user(number: str, query: str):
        uid = sql("select auth_user_id from employees where whatsapp_number = %s", number)[0][0]
        with psycopg.connect(DB_URL, autocommit=False) as conn:
            conn.execute("set local role authenticated")
            conn.execute("select set_config('request.jwt.claim.sub', %s, true)", (str(uid),))
            return conn.execute(query).fetchall()

    assert [r[0] for r in as_user(RAVI, "select title from tasks")] == ["Ravi task"]
    assert sorted(r[0] for r in as_user(ARUN, "select title from tasks")) == ["Priya task", "Ravi task"]
    assert sorted(r[0] for r in as_user(RAVI, "select name from employees")) == ["Ravi"]
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(RAVI, "update tasks set status = 'completed'")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(RAVI, "select * from whatsapp_messages")
    with psycopg.connect(DB_URL) as conn:                                     # anonymous: nothing
        conn.execute("set local role anon")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("select * from tasks")


# ---------------------------------------------------------------- WhatsApp creation switched off
def test_whatsapp_task_creation_off_points_to_web_app(make_client, graph):
    client = make_client(whatsapp_task_creation=False, public_app_url="https://tasks.example")
    post_webhook(client, text_payload(ARUN, "TASK @Ravi Create beta report"))
    assert sql("select count(*) from tasks")[0][0] == 0
    assert "https://tasks.example" in graph.to(ARUN)[-1]["text"]["body"]


def test_unknown_api_route_and_settings_admin_only(web):
    assert web.get("/api/nope", headers=h(ADMIN)).status_code == 404
    assert web.get("/api/settings", headers=h(ARUN)).status_code == 403
    s = web.get("/api/settings", headers=h(ADMIN)).json()
    assert s["workflow"]["reminder_1_minutes"] == 60 and s["whatsapp"]["templates"]["assignment"] == "task_assignment_v2"
    assert uuid.UUID(web.get("/api/me", headers=h(ADMIN)).json()["id"])


def test_web_app_shell_is_served_but_backend_paths_are_not(make_client, monkeypatch):
    from app.main import WEB_DIST
    monkeypatch.setenv("APP_ENV", "production")
    client = make_client(app_env="production")
    if (WEB_DIST / "index.html").is_file():
        for page in ("/", "/tasks/123", "/login"):
            r = client.get(page)
            assert r.status_code == 200 and "<div id=\"root\">" in r.text, page
    for path in ("/docs", "/openapi.json", "/admin/pending", "/webhook/x"):
        assert client.get(path).status_code in (404, 405), path


def test_csv_export_neutralises_formulas(web, seeds):
    create(web, ARUN, RAVI, seeds, title="=HYPERLINK(\"http://x\")")
    text = web.get("/api/tasks/export.csv", headers=h(ARUN)).text
    assert "'=HYPERLINK" in text


# ------------------------------------------------------------------ completion notices (010)
def _body(m: dict) -> str:
    if m.get("type") == "template":
        return " ".join(p["text"] for c in m["template"]["components"] for p in c["parameters"])
    return m["text"]["body"]


def test_completion_tells_creator_and_reporting_manager(web, seeds, graph):
    t = create(web, ADMIN, RAVI, seeds)["task"]                    # Admin creates, Ravi (TL Arun) does it
    graph.sent.clear()
    r = web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "completed"})
    assert r.status_code == 200
    assert sorted(m["to"] for m in graph.sent) == sorted([ADMIN, ARUN])      # never Ravi himself
    for m in graph.sent:
        assert "Ravi" in _body(m) and "T-0001" in _body(m)
    kinds = dict(sql("select kind, status from task_notifications where task_id = %s and kind like 'completion%%'", t["id"]))
    assert kinds == {"completion_creator": "sent", "completion_manager": "sent"}


def test_whatsapp_done_sends_ack_and_one_notice(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)                                  # creator Arun is also Ravi's TL
    graph.sent.clear()
    post_webhook(web, text_payload(RAVI, "Done"))
    assert graph.to(RAVI)[-1]["text"]["body"].startswith("Hi Ravi,\n\nYour task has been successfully completed.")
    [m] = graph.to(ARUN)
    assert "Ravi" in _body(m) and "T-0001" in _body(m)
    assert m["type"] == "text" or m["template"]["name"] == "task_completed_v1"   # template outside the 24h window


def test_manager_completing_does_not_notify_themselves(web, seeds, graph):
    t = create(web, ARUN, RAVI, seeds)["task"]
    graph.sent.clear()
    assert web.post(f"/api/tasks/{t['id']}/status", headers=h(ARUN), json={"status": "completed"}).status_code == 200
    assert graph.sent == []                                        # Arun is creator and TL and did it himself


def test_reminders_page_completions_filter(web, seeds, graph):
    t = create(web, ADMIN, RAVI, seeds)["task"]
    web.post(f"/api/tasks/{t['id']}/status", headers=h(RAVI), json={"status": "completed"})
    rows = web.get("/api/notifications?kind=completion", headers=h(ADMIN)).json()["rows"]
    assert sorted(r["kind"] for r in rows) == ["completion_creator", "completion_manager"]


# ------------------------------------------------------------------ assigner confirmation (011)
def test_assigner_gets_confirmation_but_not_for_self_assigned(web, seeds, graph):
    create(web, ARUN, RAVI, seeds)
    [m] = graph.to(ARUN)
    assert m["type"] == "template" and m["template"]["name"] == "task_assigned_confirmation_v1"
    params = [p["text"] for c in m["template"]["components"] for p in c["parameters"]]
    assert params[0] == "Arun" and params[1] == "Ravi" and params[-1] == "T-0001"
    graph.sent.clear()
    create(web, ARUN, ARUN, seeds, title="My own task")
    assert len(graph.to(ARUN)) == 1                                  # only the assignment itself, no confirmation


def test_every_stage_goes_out_in_order(web, seeds, graph):
    """Assignment, reminders 1-3 and escalation each reach the right person exactly once."""
    create(web, ARUN, RAVI, seeds)
    for minutes in (61, 121, 181, 241):
        set_times("T-0001", created_min_ago=minutes, start_min_ago=minutes)
        run_scheduler(web)
    run_scheduler(web)                                              # extra run sends nothing new
    kinds = sql("select kind, status, recipient_number from task_notifications order by created_at")
    assert [(k, s) for k, s, _ in kinds] == [("assignment", "sent"), ("assignment_confirmation", "sent"),
                                           ("reminder_1", "sent"), ("reminder_2", "sent"),
                                           ("reminder_3", "sent"), ("escalation", "sent")]
    to = {k: n for k, _, n in kinds}
    assert to["reminder_3"] == RAVI and to["escalation"] == ARUN
