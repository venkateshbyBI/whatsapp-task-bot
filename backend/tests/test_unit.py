"""Unit tests: no database, no network."""
import hashlib
import hmac

import pytest

from app.messages import TEMPLATES, build_notification, render
from app.parser import DirectMessageParser, GroupMessageParser, Inbound, normalize_number, parse_completion
from app.whatsapp import verify_signature
from tests.conftest import make_settings

DIRECTORY = [
    {"id": "u-ravi", "name": "Ravi", "whatsapp_number": "919800000003"},
    {"id": "u-ravik", "name": "Ravi Kumar", "whatsapp_number": "919800000006"},
    {"id": "u-priya", "name": "Priya", "whatsapp_number": "919800000004"},
]


def inbound(text, group_id=None, interactive_id=None, msg_type="text"):
    return Inbound("wamid.x", "919800000001", msg_type, text, interactive_id, group_id, None, {})


@pytest.mark.parametrize("text,ids,task", [
    ("Please create beta report @Ravi", ["u-ravi"], "Create beta report"),
    ("TASK @Ravi Create beta report", ["u-ravi"], "Create beta report"),
    ("task: @priya send payout sheet", ["u-priya"], "Send payout sheet"),
    ("@Ravi Kumar update menu prices", ["u-ravik"], "Update menu prices"),
    ("@Ravi @Priya prepare Swiggy offers", ["u-ravi", "u-priya"], "Prepare Swiggy offers"),
    ("/task 919800000004 check stock", ["u-priya"], "Check stock"),
    ("/task 9800000004 check stock", ["u-priya"], "Check stock"),
    ("@919800000003 call the vendor", ["u-ravi"], "Call the vendor"),
])
def test_assignment_parsing(text, ids, task):
    a = DirectMessageParser().parse_assignment(inbound(text), DIRECTORY)
    assert a.assignee_ids == ids and a.task_text == task and a.unresolved == []


@pytest.mark.parametrize("text,ids,task", [
    ("@Ravi\nTask: Create beta report", ["u-ravi"], "Create beta report"),
    ("@venky\nTask: Create all brands daily reports", [], None),            # unknown name -> unresolved
    ("@Priya Task: Create all brands daily reports", ["u-priya"], "Create all brands daily reports"),
    ("@Ravi\nTask - send the payout sheet", ["u-ravi"], "Send the payout sheet"),
    ("@Ravi task list for tomorrow", ["u-ravi"], "Task list for tomorrow"),   # 'task' as a normal word is kept
])
def test_assignment_task_label_format(text, ids, task):
    a = DirectMessageParser().parse_assignment(inbound(text), DIRECTORY)
    assert a.assignee_ids == ids
    if task:
        assert a.task_text == task


def test_assignment_unknown_and_none():
    a = DirectMessageParser().parse_assignment(inbound("@Suresh fix the printer"), DIRECTORY)
    assert a.assignee_ids == [] and a.unresolved == ["Suresh"]
    assert DirectMessageParser().parse_assignment(inbound("good morning team"), DIRECTORY) is None


def test_parser_modes_are_separate():
    assert DirectMessageParser().parse_assignment(inbound("@Ravi x y", group_id="G1"), DIRECTORY) is None
    assert GroupMessageParser().parse_assignment(inbound("@Ravi x y"), DIRECTORY) is None
    assert GroupMessageParser().parse_assignment(inbound("@Ravi do x", group_id="G1"), DIRECTORY).assignee_ids == ["u-ravi"]


@pytest.mark.parametrize("text,refs", [
    ("Done", []), ("done!", []), ("Completed", []), ("Task done ✅", []), ("ok done sir", []),
    ("Done T-0142", ["t-0142"]), ("done t142", ["t142"]), ("Completed #12, T-0013", ["#12", "t-0013"]),
    ("T-0007 done", ["t-0007"]),
])
def test_completion_parsing(text, refs):
    c = parse_completion(inbound(text))
    assert c is not None and c.refs == refs


@pytest.mark.parametrize("text", ["done with lunch, coming back", "not yet", "@Ravi done?", "Doneeee"])
def test_not_completion(text):
    assert parse_completion(inbound(text)) is None


def test_interactive_completion():
    c = parse_completion(inbound("T-0001", interactive_id="done:abc-123", msg_type="interactive"))
    assert c.task_id == "abc-123"


def test_normalize_number():
    assert normalize_number("+91 98765-43210") == "919876543210"
    assert normalize_number("9876543210") == "919876543210"


def test_signature():
    raw = b'{"a":1}'
    good = "sha256=" + hmac.new(b"s3cret", raw, hashlib.sha256).hexdigest()
    assert verify_signature(raw, good, "s3cret")
    assert not verify_signature(raw, good, "wrong") and not verify_signature(raw, None, "s3cret")


def test_template_rules():
    for t in TEMPLATES.values():
        n = t.body.count("{{")
        assert len(t.example) == n
        assert not t.body.startswith("{{") and not t.body.rstrip().endswith("}}")
        assert render(t, list(t.example)).count("{{") == 0


def test_build_notification_texts():
    task = {"short_ref": "T-0142", "task_text": "Create beta report", "created_at": "2026-12-03T04:45:00+00:00",
            "assignee": {"name": "Ravi"}, "assigner": {"name": "Arun"}}
    n = {"task": task}
    r1 = build_notification("reminder_1", n, "Asia/Kolkata")
    assert r1.text.startswith("Hi Ravi,\n\nReminder: your task is still pending.")
    assert "Task ID: T-0142\nDeadline: -\nStatus: Pending" in r1.text and "reply IN PROGRESS" in r1.text and "reply DONE" in r1.text
    assert r1.params[0] == "1"
    assert "This is your second reminder." in build_notification("reminder_2", n, "Asia/Kolkata").text
    r3 = build_notification("reminder_3", n, "Asia/Kolkata")
    assert "This is your final reminder." in r3.text and "immediately" in r3.text
    assert r3.template.name == "task_final_reminder_v2"
    esc = build_notification("escalation", n, "Asia/Kolkata")
    assert esc.text.startswith("Hi Arun,\n\nEscalation Alert!\n\nRavi has not completed the assigned task despite receiving three reminders.")
    assert "Assigned To: Ravi\nCreated By: Arun\nDeadline: -\nCurrent Status: Pending" in esc.text
    assert esc.params[0] == "Arun" and esc.params[1] == "Ravi"


def test_build_notification_web_task_fields():
    task = {"short_ref": "T-0007", "title": "Create Beta Report", "task_text": "Create Beta Report",
            "client": {"name": "Seeds Lifestyle"}, "due_at": "2026-12-21T11:30:00+00:00",
            "created_at": "2026-12-21T04:00:00+00:00", "start_at": "2026-12-21T04:00:00+00:00",
            "display_status": "in_progress", "assignee": {"name": "Ravi"}, "assigner": {"name": "Arun"}}
    a = build_notification("assignment", {"task": task}, "Asia/Kolkata")
    assert a.text.startswith("Hi Ravi,\n\nArun has assigned a new task to you.")
    assert "Client: Seeds Lifestyle" in a.text and "Task ID: T-0007\nStart: 21-12-2026 09:30 AM\nDeadline: 21-12-2026 05:00 PM\nStatus: Pending" in a.text
    assert "To start the task, reply IN PROGRESS.\nTo complete the task, reply DONE." in a.text
    assert a.params == ["Ravi", "Arun", "Seeds Lifestyle", "Create Beta Report", "21-12-2026 05:00 PM", "T-0007"]
    e = build_notification("escalation", {"task": task, "recipient": {"name": "Arun"}}, "Asia/Kolkata")
    assert "Client: Seeds Lifestyle" in e.text and "Current Status: Pending" in e.text and "Assigned To: Ravi" in e.text and "Deadline: 21-12-2026 05:00 PM" in e.text
    assert build_notification("completion_ack", {"task": task}, "Asia/Kolkata").text.startswith(
        "Hi Ravi,\n\nYour task has been successfully completed.")


def test_self_assigned_texts():
    me = {"id": "e1", "name": "Venkatesh"}
    task = {"short_ref": "T-0012", "title": "Create reports", "task_text": "Create reports", "priority": "urgent",
            "due_at": "2026-12-26T13:53:00+00:00", "assignee": me, "assigner": me, "description": "Weekly"}
    a = build_notification("assignment", {"task": task}, "Asia/Kolkata")
    assert a.text.startswith("Hi Venkatesh,\n\nYou have created a new task and assigned it to yourself.")
    assert "Details: Weekly" in a.text and "Priority: Urgent" in a.text and "Deadline: 26-12-2026 07:23 PM" in a.text
    e = build_notification("escalation", {"task": task, "recipient": me}, "Asia/Kolkata")
    assert e.text.startswith("Hi Venkatesh,\n\nEscalation Alert!\n\nYou have not completed your task despite "
                             "receiving three reminders. Please review the task, identify the reason for the delay, "
                             "resolve any blockers, and take the necessary action to complete it.")


def test_production_guards():
    with pytest.raises(ValueError):
        make_settings(app_env="production", time_scale=60)
    with pytest.raises(ValueError):
        make_settings(app_env="production", dry_run=True)
    with pytest.raises(ValueError):
        make_settings(test_allowed_recipients="")      # test env needs an allowlist
    s = make_settings(time_scale=60)
    assert s.thresholds == {"p_reminder_1_min": 1, "p_reminder_2_min": 2, "p_reminder_3_min": 3,
                            "p_escalation_min": 4}
