"""Turns inbound WhatsApp messages into commands.

Input modes share one interface (InputParser) so both feed the same task pipeline:
- DirectMessageParser: Team Leader messages the business number 1:1 (active today)
- GroupMessageParser : Team Leader tags someone in a bot-enabled group (needs Groups API / OBA)
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Protocol

from app.timeutil import from_unix

DONE_WORDS = {"done", "completed", "complete", "finished"}
FILLER_WORDS = {"task", "is", "the", "it", "ok", "okay", "sir", "mam", "madam", "and", "has", "been",
                "have", "i", "already", "all", "my", "this", "that", "now", "ref", "reference", "no"}
REF_TOKEN = re.compile(r"^#?t?-?\d{1,8}$", re.IGNORECASE)
COMMAND_PREFIX = re.compile(r"^\s*(?:/task|task)\s*[:\-]?\s*", re.IGNORECASE)
POLITE_PREFIX = re.compile(r"^(?:please|pls|plz|kindly)\b[\s,]*", re.IGNORECASE)
TASK_LABEL = re.compile(r"^(?:/task|task)\s*[:\-]\s*", re.IGNORECASE)   # "Task: ..." label (colon or dash required)
NUMBER_MENTION = re.compile(r"@\+?(\d{8,15})(?!\d)")
BARE_NUMBER_START = re.compile(r"^\+?(\d{10,15})\b")
LEFTOVER_MENTION = re.compile(r"@([^\s@,.;:!?]+)")


def normalize_number(raw: str | None, country_code: str = "91") -> str:
    digits = "".join(c for c in (raw or "") if c.isdigit())
    if len(digits) == 10 and country_code:
        digits = country_code + digits
    return digits


@dataclass
class Inbound:
    wa_message_id: str
    from_number: str
    msg_type: str
    text: str
    interactive_id: str | None
    group_id: str | None
    timestamp: object
    raw: dict
    context_id: str | None = None

    @classmethod
    def from_webhook(cls, msg: dict) -> "Inbound":
        msg_type = msg.get("type", "")
        text, interactive_id = "", None
        if msg_type == "text":
            text = (msg.get("text") or {}).get("body", "")
        elif msg_type == "interactive":
            inter = msg.get("interactive") or {}
            reply = inter.get("list_reply") or inter.get("button_reply") or {}
            interactive_id, text = reply.get("id"), reply.get("title", "")
        elif msg_type == "button":   # quick-reply button on a template
            btn = msg.get("button") or {}
            interactive_id, text = btn.get("payload"), btn.get("text", "")
        return cls(
            wa_message_id=msg.get("id", ""),
            from_number=msg.get("from") or "",
            msg_type=msg_type,
            text=(text or "").strip(),
            interactive_id=interactive_id,
            group_id=msg.get("group_id"),
            timestamp=from_unix(msg.get("timestamp")),
            raw=msg,
            context_id=(msg.get("context") or {}).get("id"),
        )


@dataclass
class Completion:
    refs: list[str] = field(default_factory=list)
    task_id: str | None = None          # from an interactive list/button choice


@dataclass
class Assignment:
    assignee_ids: list[str]
    task_text: str
    unresolved: list[str] = field(default_factory=list)


@dataclass
class StartWork:
    refs: list[str] = field(default_factory=list)
    task_id: str | None = None


START_KEYS = {"progress", "inprogress", "started", "start", "starting"}
START_WORDS = START_KEYS | {"in", "working", "work", "on", "begun", "begin", "mark", "as", "set", "status"}


def parse_start(inbound: Inbound) -> StartWork | None:
    """'IN PROGRESS', 'in-progress T-0012', 'Started 12' (any case). Other words → None (ordinary chat)."""
    if inbound.interactive_id and inbound.interactive_id.startswith("start:"):
        return StartWork(task_id=inbound.interactive_id.removeprefix("start:"))
    cleaned = re.sub(r"[^\w\s#-]", " ", inbound.text.lower()).replace("in-progress", "inprogress")
    tokens = [t for t in re.split(r"[\s,]+", cleaned) if t]
    if not tokens or not any(t in START_KEYS for t in tokens):
        return None
    refs: list[str] = []
    for t in tokens:
        if t in START_WORDS or t in FILLER_WORDS:
            continue
        if REF_TOKEN.match(t):
            refs.append(t)
            continue
        return None
    return StartWork(refs=refs)


def parse_completion(inbound: Inbound) -> Completion | None:
    if inbound.interactive_id and inbound.interactive_id.startswith("done:"):
        return Completion(task_id=inbound.interactive_id.removeprefix("done:"))
    cleaned = re.sub(r"[^\w\s#-]", " ", inbound.text.lower())
    tokens = [t for t in re.split(r"[\s,]+", cleaned) if t]
    if not tokens or not any(t in DONE_WORDS for t in tokens):
        return None
    refs: list[str] = []
    for t in tokens:
        if t in DONE_WORDS or t in FILLER_WORDS:
            continue
        if REF_TOKEN.match(t):
            refs.append(t)
            continue
        return None   # some other word: ordinary chat, e.g. "done with lunch"
    return Completion(refs=refs)


class InputParser(Protocol):
    def parse_assignment(self, inbound: Inbound, directory: list[dict]) -> Assignment | None: ...


class MentionAssignmentParser:
    """Shared logic: '@Name task', 'TASK @Name task', 'task text @Name', '/task 9198xxxxxxxx task'."""

    def __init__(self, country_code: str = "91"):
        self.cc = country_code

    def parse_assignment(self, inbound: Inbound, directory: list[dict]) -> Assignment | None:
        if inbound.msg_type != "text" or not inbound.text:
            return None
        text = inbound.text.strip()
        had_prefix = bool(COMMAND_PREFIX.match(text))
        text = COMMAND_PREFIX.sub("", text, count=1)

        by_number = {e["whatsapp_number"]: e for e in directory}
        found: list[tuple[int, str]] = []   # (position, employee id) keeps tag order

        def take_number(num: str, pos: int) -> bool:
            emp = by_number.get(normalize_number(num, self.cc))
            if emp:
                found.append((pos, emp["id"]))
                return True
            return False

        unresolved: list[str] = []

        # 1) @9198xxxxxxxx mentions
        def _num(m: re.Match) -> str:
            if not take_number(m.group(1), m.start()):
                unresolved.append(m.group(1))
            return " " * len(m.group(0))
        text = NUMBER_MENTION.sub(_num, text)

        # 2) /task 9198xxxxxxxx text  (number without @, only right after the command word)
        if had_prefix:
            m = BARE_NUMBER_START.match(text.lstrip())
            if m and take_number(m.group(1), 0):
                text = text.lstrip()[m.end():]

        # 3) @Name mentions, longest names first ("@Ravi Kumar" before "@Ravi")
        for emp in sorted(directory, key=lambda e: len(e["name"]), reverse=True):
            pattern = re.compile(r"@" + re.escape(emp["name"].strip()) + r"(?![\w])", re.IGNORECASE)

            def _name(m: re.Match, emp_id=emp["id"]) -> str:
                found.append((m.start(), emp_id))
                return " " * len(m.group(0))
            text = pattern.sub(_name, text)

        # 4) anything still looking like a mention is an unknown person
        unresolved += LEFTOVER_MENTION.findall(text)
        text = LEFTOVER_MENTION.sub(" ", text)

        assignees: list[str] = []
        for _, emp_id in sorted(found):
            if emp_id not in assignees:
                assignees.append(emp_id)

        task_text = clean_task_text(text)
        if not assignees and not unresolved:
            return None
        return Assignment(assignee_ids=assignees, task_text=task_text, unresolved=unresolved)


def clean_task_text(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip(" -:,.;\t\n")
    text = TASK_LABEL.sub("", text, count=1).strip(" -:,.;")      # '@Venky \n Task: Create report'
    text = POLITE_PREFIX.sub("", text).strip(" -:,.;")
    return text[:1].upper() + text[1:] if text else ""


class DirectMessageParser(MentionAssignmentParser):
    def parse_assignment(self, inbound: Inbound, directory: list[dict]) -> Assignment | None:
        if inbound.group_id:
            return None
        return super().parse_assignment(inbound, directory)


class GroupMessageParser(MentionAssignmentParser):
    def parse_assignment(self, inbound: Inbound, directory: list[dict]) -> Assignment | None:
        if not inbound.group_id:
            return None
        return super().parse_assignment(inbound, directory)


def looks_like_assignment_attempt(text: str) -> bool:
    t = text.strip().lower()
    return "@" in t or t.startswith(("task", "/task"))
