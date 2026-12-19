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
    assert "Reminder 1: Your task is still pending" in build_notification("reminder_1", n, "Asia/Kolkata").text
    assert build_notification("reminder_3", n, "Asia/Kolkata").text.startswith("Final reminder")
    esc = build_notification("escalation", n, "Asia/Kolkata").text
    assert "Task Escalation Alert!" in esc and "03 Dec 2026, 10:15 AM IST" in esc
    assert build_notification("completion_ack", n, "Asia/Kolkata").text.startswith(
        "Task completed successfully. Thank you!")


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
