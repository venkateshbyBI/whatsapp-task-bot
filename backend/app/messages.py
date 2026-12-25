"""All user-facing wording and the WhatsApp template definitions (single source of truth).

Templates are UTILITY category, language 'en'. backend/whatsapp_templates/whatsapp_templates.json is generated
from TEMPLATES (python -m scripts.export_templates) and is what you submit in WhatsApp Manager.
"""
from __future__ import annotations

from dataclasses import dataclass

from zoneinfo import ZoneInfo

from app.timeutil import now_utc, parse_ts


@dataclass(frozen=True)
class TemplateDef:
    name: str
    body: str
    example: tuple[str, ...]
    category: str = "UTILITY"
    language: str = "en"


TEMPLATES: dict[str, TemplateDef] = {
    "assignment": TemplateDef(
        name="task_assignment_v2",
        body=("Hi {{1}}, a new task has been assigned to you by {{2}}.\n\n"
              "Client: {{3}}\nTask: {{4}}\nDue: {{5}}\nRef: {{6}}\n\n"
              "Please complete the task before the deadline. Reply Done when it is completed."),
        example=("Ravi", "Arun", "Seeds Lifestyle", "Create beta report", "21-12-2026 05:00 PM", "T-0142"),
    ),
    "reminder": TemplateDef(
        name="task_reminder_v2",
        body=("Task update: the task assigned to you is still open. This is reminder {{1}}.\n\n"
              "Task: {{2}}\nRef: {{3}}\n\nReply Done once it is completed."),
        example=("1", "Create beta report", "T-0142"),
    ),
    "final_reminder": TemplateDef(
        name="task_final_reminder_v2",
        body=("Task update: the task assigned to you is still open and is now overdue. "
              "This is the final reminder.\n\n"
              "Task: {{1}}\nRef: {{2}}\n\nReply Done once it is completed."),
        example=("Create beta report", "T-0142"),
    ),
    "escalation": TemplateDef(
        name="task_escalation_v2",
        body=("Hi {{1}}, the task assigned to {{2}} has not been completed within the expected time.\n\n"
              "Client: {{3}}\nTask: {{4}}\nRef: {{5}}\nTask Status: {{6}}\nElapsed Time: {{7}}\n\n"
              "Please connect with {{8}} and resolve any issues preventing completion."),
        example=("Arun", "Ravi", "Seeds Lifestyle", "Create beta report", "T-0142", "In Progress", "4 hours",
                 "Ravi"),
    ),
    "assignment_confirmation": TemplateDef(
        name="task_assigned_confirmation_v1",
        body=("Hi {{1}}, your task has been assigned to {{2}}.\n\n"
              "Client: {{3}}\nTask: {{4}}\nDue: {{5}}\nRef: {{6}}\n\n"
              "You will get a message when it is completed."),
        example=("Arun", "Ravi", "Seeds Lifestyle", "Create beta report", "21-12-2026 05:00 PM", "T-0142"),
    ),
    "completion": TemplateDef(
        name="task_completed_v1",
        body=("Hi {{1}}, a task has been completed.\n\n"
              "Completed by: {{2}}\nClient: {{3}}\nTask: {{4}}\nRef: {{5}}\nCompleted at: {{6}}\n\n"
              "No action is needed."),
        example=("Arun", "Ravi", "Seeds Lifestyle", "Create beta report", "T-0142", "21-12-2026 04:35 PM"),
    ),
}

STATUS_LABELS = {"not_started": "Not Started", "in_progress": "In Progress", "overdue": "Overdue",
                 "completed": "Completed", "cancelled": "Cancelled", "pending": "Pending"}


def render(template: TemplateDef, params: list[str]) -> str:
    """Fills a template's {{1}}, {{2}}… (used by the tests to check every template is complete)."""
    body = template.body
    for i, value in enumerate(params, start=1):
        body = body.replace("{{%d}}" % i, value)
    return body


@dataclass
class Outgoing:
    """What to send for one notification: template name+params and the equivalent free-form text."""
    template: TemplateDef | None
    params: list[str]
    text: str


def _title(task: dict) -> str:
    return task.get("title") or task.get("task_text") or "-"


def _client(task: dict) -> str | None:
    return (task.get("client") or {}).get("name")


def _due(task: dict, tz: str) -> tuple[str, str] | None:
    due = parse_ts(task.get("due_at"))
    if due is None:
        return None
    local = due.astimezone(ZoneInfo(tz))
    return local.strftime("%d-%m-%Y"), local.strftime("%I:%M %p")


def _elapsed(task: dict) -> str:
    starts = [t for t in (parse_ts(task.get("start_at")), parse_ts(task.get("created_at"))) if t is not None]
    if not starts:
        return "-"
    minutes = max(0, int((now_utc() - max(starts)).total_seconds() // 60))
    h, m = divmod(minutes, 60)
    hours = f"{h} hour" + ("" if h == 1 else "s")
    return hours if m == 0 else f"{hours} {m} min"


def assignment_text(task: dict, tz: str) -> str:
    assignee, assigner = task["assignee"], task["assigner"]
    lines = [f"Hi {assignee['name']},", "",
             f"A new task has been assigned to you by {assigner['name']}.", ""]
    if _client(task):
        lines.append(f"Client: {_client(task)}")
    lines.append(f"Task: {_title(task)}")
    if task.get("description"):
        lines.append(f"Details: {task['description']}")
    due = _due(task, tz)
    if due:
        lines += [f"Due Date: {due[0]}", f"Due Time: {due[1]}"]
    lines += [f"Ref: {task['short_ref']}", "",
              "Please complete the task before the deadline. Reply Done when it is completed."]
    return "\n".join(lines)


def reminder_text(n: int, task: dict) -> str:
    name, what, ref = task["assignee"]["name"], _title(task), task["short_ref"]
    opening = {1: "Your task is still pending.",
               2: "This is your second reminder.\n\nYour task is still pending. Please complete it.",
               3: "This is your final reminder.\n\nYour task is still pending. Please complete it immediately."}[n]
    closing = "Please complete it as soon as possible.\n\n" if n == 1 else ""
    return (f"Hi {name},\n\n{opening}\n\nTask: {what}\nRef: {ref}\n\n"
            f"{closing}Reply Done when it is completed.")


def escalation_text(task: dict, recipient_name: str) -> str:
    assignee = task["assignee"]["name"]
    status = STATUS_LABELS.get(task.get("display_status") or task.get("progress") or "pending", "Pending")
    lines = [f"Hi {recipient_name},", "",
             f"Task assigned to {assignee} has not been completed within the expected time.", ""]
    if _client(task):
        lines.append(f"Client: {_client(task)}")
    lines += [f"Task: {_title(task)}", f"Ref: {task['short_ref']}", f"Assigned To: {assignee}",
              f"Task Status: {status}", f"Elapsed Time: {_elapsed(task)}", "",
              f"Please connect with {assignee} and resolve any issues preventing completion."]
    return "\n".join(lines)


def build_notification(kind: str, notif: dict, tz: str) -> Outgoing:
    task = notif["task"]
    assignee, assigner = task["assignee"], task["assigner"]
    ref, what = task["short_ref"], _title(task)
    recipient = notif.get("recipient") or {}

    if kind == "assignment":
        t = TEMPLATES["assignment"]
        due = _due(task, tz)
        p = [assignee["name"], assigner["name"], _client(task) or "-", what,
             f"{due[0]} {due[1]}" if due else "-", ref]
        return Outgoing(t, p, assignment_text(task, tz))
    if kind in ("reminder_1", "reminder_2", "reminder_3"):
        n = int(kind[-1])
        if n == 3:
            t, p = TEMPLATES["final_reminder"], [what, ref]
        else:
            t, p = TEMPLATES["reminder"], [str(n), what, ref]
        return Outgoing(t, p, reminder_text(n, task))
    if kind == "escalation":
        t = TEMPLATES["escalation"]
        name = recipient.get("name") or assigner["name"]
        status = STATUS_LABELS.get(task.get("display_status") or task.get("progress") or "pending", "Pending")
        p = [name, assignee["name"], _client(task) or "-", what, ref, status, _elapsed(task), assignee["name"]]
        return Outgoing(t, p, escalation_text(task, name))
    if kind == "assignment_confirmation":
        t = TEMPLATES["assignment_confirmation"]
        due = _due(task, tz)
        due_s = f"{due[0]} {due[1]}" if due else "-"
        name = recipient.get("name") or assigner["name"]
        p = [name, assignee["name"], _client(task) or "-", what, due_s, ref]
        return Outgoing(t, p, assignment_confirmation_text(name, task, due_s))
    if kind == "completion_ack":
        return Outgoing(None, [], completion_ack(ref, what))
    if kind in ("completion_creator", "completion_manager"):
        t = TEMPLATES["completion"]
        name = recipient.get("name") or "there"
        by = (notif.get("completer") or {}).get("name") or assignee["name"]
        done = parse_ts(task.get("completed_at")) or now_utc()
        when = done.astimezone(ZoneInfo(tz)).strftime("%d-%m-%Y %I:%M %p")
        p = [name, by, _client(task) or "-", what, ref, when]
        return Outgoing(t, p, completion_notice_text(name, by, task, when))
    raise ValueError(f"unknown notification kind {kind}")


# ---------------------------------------------------------------- free-form replies
def assignment_confirmation_text(recipient_name: str, task: dict, due: str) -> str:
    lines = [f"Hi {recipient_name},", "", f"✅ Task assigned to {task['assignee']['name']}.", ""]
    if _client(task):
        lines.append(f"Client: {_client(task)}")
    lines += [f"Task: {_title(task)}", f"Due: {due}", f"Ref: {task['short_ref']}", "",
              "You will get a message when it is completed."]
    return "\n".join(lines)


def completion_notice_text(recipient_name: str, by: str, task: dict, when: str) -> str:
    lines = [f"Hi {recipient_name},", "", "✅ A task has been completed.", "", f"Completed by: {by}"]
    if _client(task):
        lines.append(f"Client: {_client(task)}")
    lines += [f"Task: {_title(task)}", f"Ref: {task['short_ref']}", f"Completed at: {when}", "", "No action is needed."]
    return "\n".join(lines)


def completion_ack(ref: str, task_text: str) -> str:
    return f"Task completed successfully. Thank you!\n\n{ref}: {task_text}"


def tl_confirmation(created: list[dict], unresolved: list[str], minutes: dict[str, int]) -> str:
    lines = [f"• {c['short_ref']} → {c['assignee']['name']}: {c['task_text']}" for c in created]
    head = "✅ Task created" if len(created) == 1 else f"✅ {len(created)} tasks created"
    body = (f"{head}\n" + "\n".join(lines) +
            f"\n\nReminders at {_h(minutes['p_reminder_1_min'])}, {_h(minutes['p_reminder_2_min'])}, "
            f"{_h(minutes['p_reminder_3_min'])}. Escalation to you at {_h(minutes['p_escalation_min'])} "
            "if still pending.")
    if unresolved:
        body += f"\n\n⚠️ Not found: {', '.join('@' + u for u in unresolved)}"
    return body


def _h(minutes: int) -> str:
    return f"{minutes // 60}h" if minutes % 60 == 0 else f"{minutes}m"


def unknown_employee(names: list[str]) -> str:
    who = ", ".join("@" + n for n in names)
    return (f"⚠️ I couldn't find {who} in the team list.\n\n"
            "Check the spelling, use their number (TASK @9198XXXXXXXX Create beta report), "
            "or ask your admin to add them.")


def empty_task_text() -> str:
    return "⚠️ Please include the task after the name, e.g.\nTASK @Ravi Create beta report"


def assign_help() -> str:
    return ("To assign a task, send:\nTASK @Ravi Create beta report\n\n"
            "or: @Ravi Create beta report\n"
            "or: /task 9198XXXXXXXX Create beta report")


def employee_help() -> str:
    return "Reply Done when your task is completed. If you have several tasks, reply Done T-0142 (the task Ref)."


def create_in_web_app(url: str) -> str:
    where = f" {url}" if url else ""
    return ("Tasks are now created in the Foresight Consulting task app" + (f":{where}" if url else "") +
            ".\n\nYou'll still get WhatsApp notifications and can reply Done to complete your own tasks.")


def unauthorized_assign() -> str:
    return "Only team leaders can assign tasks. Reply Done when your own task is completed."


def unauthorized_complete(ref: str, assignee_name: str) -> str:
    return f"⛔ You can't close {ref}: it's assigned to {assignee_name}."


def task_not_found(ref: str) -> str:
    return f"⚠️ No task found with reference {ref.upper()}. Check the Ref and try again."


def already_completed(ref: str) -> str:
    return f"ℹ️ {ref} is already completed."


def task_cancelled(ref: str) -> str:
    return f"ℹ️ {ref} was cancelled, nothing to do."


def no_pending_tasks() -> str:
    return "You have no pending tasks. 👍"


def disambiguation_body(tasks: list[dict]) -> str:
    return (f"You have {len(tasks)} pending tasks. Which one did you complete?\n\n"
            f"Tap Choose task, or reply Done {tasks[0]['short_ref']} (with the Ref).")


def disambiguation_text(tasks: list[dict]) -> str:
    lines = [f"{i}. {t['short_ref']}: {t['task_text']}" for i, t in enumerate(tasks, start=1)]
    return (f"You have {len(tasks)} pending tasks:\n" + "\n".join(lines) +
            f"\n\nReply Done with the Ref, e.g. Done {tasks[0]['short_ref']}")
