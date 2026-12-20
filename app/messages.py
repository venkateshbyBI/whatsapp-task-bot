"""All user-facing wording and the WhatsApp template definitions (single source of truth).

Templates are UTILITY category, language 'en'. templates/whatsapp_templates.json is generated
from TEMPLATES (python -m scripts.export_templates) and is what you submit in WhatsApp Manager.
"""
from __future__ import annotations

from dataclasses import dataclass

from app.timeutil import to_local_str


@dataclass(frozen=True)
class TemplateDef:
    name: str
    body: str
    example: tuple[str, ...]
    category: str = "UTILITY"
    language: str = "en"


TEMPLATES: dict[str, TemplateDef] = {
    "assignment": TemplateDef(
        name="task_assignment_v1",
        body=("Hi {{1}}, a new task has been assigned by {{2}}.\n\n"
              "Task: {{3}}\nRef: {{4}}\n\nReply Done when completed."),
        example=("Ravi", "Arun", "Create beta report", "T-0142"),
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
        name="task_escalation_v1",
        body=("Task Escalation Alert! Task assigned to {{1}} has not been completed within 4 hours.\n\n"
              "Task: {{2}} ({{3}})\nAssigned at: {{4}}\n\n"
              "Please connect with {{5}} and resolve any issues."),
        example=("Ravi", "Create beta report", "T-0142", "03 Dec 2026, 10:15 AM IST", "Ravi"),
    ),
}


def render(template: TemplateDef, params: list[str]) -> str:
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


def build_notification(kind: str, notif: dict, tz: str) -> Outgoing:
    task = notif["task"]
    assignee, assigner = task["assignee"], task["assigner"]
    ref, what = task["short_ref"], task["task_text"]

    if kind == "assignment":
        t = TEMPLATES["assignment"]
        p = [assignee["name"], assigner["name"], what, ref]
    elif kind in ("reminder_1", "reminder_2"):
        t = TEMPLATES["reminder"]
        p = [kind[-1], what, ref]
    elif kind == "reminder_3":
        t = TEMPLATES["final_reminder"]
        p = [what, ref]
    elif kind == "escalation":
        t = TEMPLATES["escalation"]
        p = [assignee["name"], what, ref, to_local_str(task["created_at"], tz), assignee["name"]]
    elif kind == "completion_ack":
        return Outgoing(None, [], completion_ack(ref, what))
    else:
        raise ValueError(f"unknown notification kind {kind}")
    return Outgoing(t, p, render(t, p))


# ---------------------------------------------------------------- free-form replies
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
