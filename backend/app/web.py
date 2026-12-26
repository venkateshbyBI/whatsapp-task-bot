"""REST API for the Foresight Consulting task web app (/api/...).

Every route except /api/public-config needs a Supabase login token (Authorization: Bearer ...).
The backend resolves the login to an employee and passes that employee's id to Postgres functions
(backend/database/migrations/008_task_management.sql), which apply the role and reporting-line rules. The browser never gets
the server key and cannot write to the database directly.
"""
from __future__ import annotations

import csv
import io
import logging
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, field_validator

from app.auth import AuthError
from app.messages import STATUS_LABELS, TEMPLATES

log = logging.getLogger("web")

ROLE_LABELS = {"admin": "Admin", "manager": "Manager", "team_leader": "Team Leader", "employee": "User"}
GROUPS = Literal["client", "employee", "manager", "team_leader", "creator", "day", "week", "month"]
PRIORITY_LABELS = {"low": "Low", "medium": "Medium", "high": "High", "urgent": "Urgent"}

ERRORS: dict[str, tuple[int, str]] = {
    "forbidden": (403, "You don't have permission to do that."),
    "not_found": (404, "Not found, or you don't have access to it."),
    "not_allowed_to_assign": (403, "You can't assign tasks to this person."),
    "unknown_assignee": (400, "Choose an active employee to assign the task to."),
    "invalid_client": (400, "Choose an active client."),
    "invalid_title": (400, "Enter a task title (up to 200 characters)."),
    "invalid_description": (400, "The description is too long (4,000 characters max)."),
    "due_required": (400, "Enter a due date and time."),
    "due_before_start": (400, "The due date and time must be after the start."),
    "invalid_priority": (400, "Choose a priority."),
    "invalid_status": (400, "Choose a valid status."),
    "task_closed": (409, "This task is already completed or cancelled."),
    "duplicate": (409, "That already exists (name, email or WhatsApp number is in use)."),
    "invalid": (400, "Some values are not valid."),
    "invalid_role": (400, "Choose a valid role."),
    "invalid_team": (400, "Choose a valid team."),
    "invalid_email": (400, "Enter a valid email address."),
    "invalid_reports_to": (400, "Choose a valid 'Reports to' person."),
    "reporting_cycle": (400, "That reporting line would create a loop."),
    "cannot_demote_self": (400, "You can't remove your own Admin role or deactivate yourself."),
    "duplicate_platform_id": (409, "That Swiggy or Zomato ID is already used by another outlet."),
}


def fail(code: str | None, detail: str | None = None) -> HTTPException:
    status, message = ERRORS.get(code or "", (400, "The request could not be completed."))
    log.info("API refused: %s %s", code, detail or "")
    return HTTPException(status, detail={"code": code or "error", "message": message})


# ------------------------------------------------------------------ request bodies
class _Aware(BaseModel):
    @staticmethod
    def _aware(v: datetime | None, tz: str = "Asia/Kolkata") -> datetime | None:
        if v is not None and v.tzinfo is None:
            return v.replace(tzinfo=ZoneInfo(tz))
        return v


class TaskCreate(_Aware):
    client_id: UUID
    assignee_id: UUID
    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = Field(None, max_length=4000)
    start_at: datetime | None = None
    due_at: datetime
    priority: Literal["low", "medium", "high", "urgent"] = "medium"
    request_id: str | None = Field(None, max_length=80)

    @field_validator("start_at", "due_at")
    @classmethod
    def aware(cls, v):
        return cls._aware(v)


class TaskUpdate(_Aware):
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, max_length=4000)
    priority: Literal["low", "medium", "high", "urgent"] | None = None
    due_at: datetime | None = None
    client_id: UUID | None = None

    @field_validator("due_at")
    @classmethod
    def aware(cls, v):
        return cls._aware(v)


class TaskStatus(BaseModel):
    status: Literal["not_started", "in_progress", "completed"]


class TaskCancel(BaseModel):
    reason: str | None = Field(None, max_length=500)


class EmployeeIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    whatsapp_number: str = Field(..., min_length=8, max_length=20)
    email: str | None = Field(None, max_length=200)
    role: Literal["admin", "manager", "team_leader", "employee"] = "employee"
    reports_to: UUID | None = None
    designation: str | None = Field(None, max_length=80)
    team: Literal["management", "sales", "operations"] | None = None
    is_active: bool = True


class LoginIn(BaseModel):
    password: str = Field(..., min_length=8, max_length=72)


class ClientIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    contact_person: str | None = Field(None, max_length=120)
    contact_email: str | None = Field(None, max_length=200)
    contact_phone: str | None = Field(None, max_length=40)
    notes: str | None = Field(None, max_length=2000)
    is_active: bool = True


PLATFORM_ID = r"^\s*[0-9]{3,12}\s*$"


class OutletIn(BaseModel):
    client_id: UUID
    brand_name: str = Field(..., min_length=1, max_length=150)
    swiggy_id: str | None = Field(None, max_length=20)
    zomato_id: str | None = Field(None, max_length=20)
    area: str | None = Field(None, max_length=120)
    city: str | None = Field(None, max_length=80)
    assigned_to: UUID | None = None
    notes: str | None = Field(None, max_length=1000)
    is_active: bool = True

    @field_validator("swiggy_id", "zomato_id")
    @classmethod
    def digits(cls, v):
        import re
        if v is None or not v.strip():
            return None
        if not re.match(PLATFORM_ID, v):
            raise ValueError("must be 3-12 digits")
        return v.strip()


class ImportRow(BaseModel):
    client_name: str = Field(..., max_length=200)
    brand_name: str | None = Field(None, max_length=200)
    swiggy_id: str | None = Field(None, max_length=30)
    zomato_id: str | None = Field(None, max_length=30)
    area: str | None = Field(None, max_length=200)
    city: str | None = Field(None, max_length=120)
    assigned_user: str | None = Field(None, max_length=200)


class ImportIn(BaseModel):
    rows: list[ImportRow] = Field(..., max_length=2000)


def temporary_password() -> str:
    """12+ characters with upper, lower, digit and symbol; no look-alike characters."""
    import secrets
    upper, lower, digits, symbols = "ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "@#$%&*!?"
    pool = upper + lower + digits + symbols
    chars = [secrets.choice(upper), secrets.choice(lower), secrets.choice(digits), secrets.choice(symbols)]
    chars += [secrets.choice(pool) for _ in range(10)]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


# ------------------------------------------------------------------ helpers
@dataclass
class Actor:
    id: str
    name: str
    role: str
    email: str | None
    raw: dict

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


def _day_start(d: date, tz: str) -> str:
    return datetime.combine(d, time.min, tzinfo=ZoneInfo(tz)).isoformat()


def task_filters(scope: str | None = None, status: str | None = None, client_id: UUID | None = None,
                 assignee_id: UUID | None = None, creator_id: UUID | None = None,
                 priority: str | None = None, date_field: str | None = None, date_from: date | None = None,
                 date_to: date | None = None, overdue: bool | None = None, q: str | None = None,
                 sort: str | None = None, tz: str = "Asia/Kolkata") -> dict:
    """Query-string filters -> the jsonb filter object the SQL functions take. date_to is inclusive."""
    f = {"scope": scope, "status": status, "client_id": str(client_id) if client_id else None,
         "assignee_id": str(assignee_id) if assignee_id else None,
         "creator_id": str(creator_id) if creator_id else None, "priority": priority,
         "date_field": date_field, "overdue": bool(overdue) if overdue else None,
         "q": (q or "").strip()[:100] or None, "sort": sort,
         "date_from": _day_start(date_from, tz) if date_from else None,
         "date_to": _day_start(date_to + timedelta(days=1), tz) if date_to else None}
    return {k: v for k, v in f.items() if v is not None}


def _local(value: str | None, tz: str) -> str:
    if not value:
        return ""
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return dt.astimezone(ZoneInfo(tz)).strftime("%d-%m-%Y %I:%M %p")


def _cell(v):
    """Stop spreadsheet apps from running user text as a formula (CSV injection)."""
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    return v


def _csv(rows: list[list], filename: str) -> Response:
    buf = io.StringIO()
    csv.writer(buf).writerows([[_cell(v) for v in row] for row in rows])
    return Response("\ufeff" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ------------------------------------------------------------------ router
def build_router() -> APIRouter:
    api = APIRouter(prefix="/api")

    def ct(request: Request):
        return request.app.state.container

    async def current_actor(request: Request, authorization: str | None = Header(None)) -> Actor:
        c = ct(request)
        if not authorization or not authorization.lower().startswith("bearer "):
            raise HTTPException(401, detail={"code": "login_required", "message": "Please log in."})
        user = await c.auth.verify(authorization.split(" ", 1)[1].strip())
        if user is None:
            raise HTTPException(401, detail={"code": "login_required", "message": "Your session expired. Please log in again."})
        emp = await c.repo.web_resolve_user(user.id, user.email)
        if not emp:
            raise HTTPException(403, detail={"code": "no_employee",
                                             "message": "Your login isn't linked to an employee. Ask your Admin to add your email."})
        if not emp.get("is_active"):
            raise HTTPException(403, detail={"code": "inactive", "message": "Your account is deactivated."})
        return Actor(id=emp["id"], name=emp["name"], role=emp["role"], email=emp.get("email"), raw=emp)

    def admin_only(actor: Actor = Depends(current_actor)) -> Actor:
        if not actor.is_admin:
            raise fail("forbidden")
        return actor

    # -------------------------------------------------------------- public
    @api.get("/public-config")
    async def public_config(request: Request):
        s = ct(request).settings
        return {"supabase_url": s.supabase_url, "supabase_publishable_key": s.supabase_publishable_key,
                "org_name": s.org_name, "timezone": s.timezone, "app_url": s.public_app_url,
                "env": s.app_env}

    # -------------------------------------------------------------- me
    @api.get("/me")
    async def me(request: Request, actor: Actor = Depends(current_actor)):
        flags = await ct(request).repo.web_login_flags(actor.id)
        return {**actor.raw, "role_label": ROLE_LABELS.get(actor.role, actor.role),
                "must_change_password": bool(flags.get("must_change_password")),
                "permissions": {
                    "manage_logins": actor.is_admin,
                    "manage_employees": actor.is_admin, "manage_clients": actor.is_admin,
                    "view_settings": actor.is_admin,
                    "assign_to_others": actor.role in ("admin", "manager", "team_leader"),
                    "view_team": actor.role in ("admin", "manager", "team_leader"),
                    "view_monitoring": actor.role in ("admin", "manager", "team_leader"),
                    "view_reports": True}}

    @api.post("/me/password-changed")
    async def password_changed(request: Request, actor: Actor = Depends(current_actor)):
        """Called by the browser right after the user set a new password (Supabase Auth)."""
        await ct(request).repo.web_set_must_change(actor.id, actor.id, False)
        return {"ok": True}

    # -------------------------------------------------------------- tasks
    def filters_dep(request: Request, scope: Literal["mine", "assigned_by_me", "team", "all"] | None = None,
                    status: Literal["not_started", "in_progress", "completed", "overdue", "pending", "cancelled"] | None = None,
                    client_id: UUID | None = None, assignee_id: UUID | None = None, creator_id: UUID | None = None,
                    priority: Literal["low", "medium", "high", "urgent"] | None = None,
                    date_field: Literal["created_at", "due_at", "start_at", "completed_at"] | None = None,
                    date_from: date | None = None, date_to: date | None = None, overdue: bool | None = None,
                    q: str | None = Query(None, max_length=100),
                    sort: Literal["created_desc", "due_asc", "due_desc", "priority"] | None = None) -> dict:
        return task_filters(scope, status, client_id, assignee_id, creator_id, priority, date_field,
                            date_from, date_to, overdue, q, sort, ct(request).settings.timezone)

    @api.get("/tasks")
    async def list_tasks(request: Request, filters: dict = Depends(filters_dep),
                         limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0),
                         actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_list_tasks(actor.id, filters, limit, offset)

    @api.get("/tasks/export.csv")
    async def export_tasks(request: Request, filters: dict = Depends(filters_dep),
                           actor: Actor = Depends(current_actor)):
        tz = ct(request).settings.timezone
        data = await ct(request).repo.web_list_tasks(actor.id, filters, 500, 0)
        rows = [["Task ID", "Client", "Title", "Created By", "Assigned To", "Created", "Start", "Due",
                 "Completed", "Status", "Priority", "Reminders", "Escalations", "Last Reminder", "Last Escalation"]]
        offset = 0
        while True:
            for t in data["rows"]:
                rows.append([t["short_ref"], (t.get("client") or {}).get("name", ""), t["title"],
                             (t.get("created_by") or {}).get("name", ""), (t.get("assigned_to") or {}).get("name", ""),
                             _local(t["created_at"], tz), _local(t["start_at"], tz), _local(t["due_at"], tz),
                             _local(t["completed_at"], tz), STATUS_LABELS.get(t["display_status"], t["display_status"]),
                             PRIORITY_LABELS.get(t["priority"], t["priority"]), t["reminder_count"],
                             t["escalation_count"], _local(t["last_reminder_at"], tz), _local(t["last_escalation_at"], tz)])
            offset += 500
            if offset >= data["total"] or offset >= 20000:
                break
            data = await ct(request).repo.web_list_tasks(actor.id, filters, 500, offset)
        return _csv(rows, "tasks.csv")

    @api.post("/tasks", status_code=201)
    async def create_task(body: TaskCreate, request: Request, actor: Actor = Depends(current_actor)):
        c = ct(request)
        res = await c.repo.web_create_task(
            actor.id, assignee_id=str(body.assignee_id), client_id=str(body.client_id), title=body.title.strip(),
            description=(body.description or "").strip() or None, start_at=body.start_at, due_at=body.due_at,
            priority=body.priority, request_id=body.request_id)
        if res.get("duplicate"):
            return {"task": res["task"], "duplicate": True, "whatsapp": None}
        if not res.get("created"):
            raise fail(res.get("error"))
        whatsapp = None
        try:
            whatsapp = await c.notifier.send_now(res["notification_id"])   # instant notification
        except Exception:
            # The notification stays queued; the next scheduler run (5 min) retries it.
            log.exception("Instant notification failed for %s", res["task"]["short_ref"])
            whatsapp = "queued"
        try:                                               # confirmation to the person who assigned it
            confirm_id = await c.repo.queue_assignment_confirmation(res["task"]["id"])
            if confirm_id:
                await c.notifier.send_now(confirm_id)
        except Exception:
            log.exception("Assigner confirmation failed for %s", res["task"]["short_ref"])
        return {"task": res["task"], "duplicate": False, "whatsapp": whatsapp}

    @api.get("/tasks/{task_id}")
    async def get_task(task_id: UUID, request: Request, actor: Actor = Depends(current_actor)):
        res = await ct(request).repo.web_get_task(actor.id, str(task_id))
        if not res:
            raise fail("not_found")
        return res

    @api.patch("/tasks/{task_id}")
    async def update_task(task_id: UUID, body: TaskUpdate, request: Request, actor: Actor = Depends(current_actor)):
        data = body.model_dump(exclude_unset=True, mode="json")
        res = await ct(request).repo.web_update_task(actor.id, str(task_id), data)
        if not res.get("ok"):
            raise fail(res.get("error"), res.get("detail"))
        return res["task"]

    @api.post("/tasks/{task_id}/status")
    async def set_status(task_id: UUID, body: TaskStatus, request: Request, actor: Actor = Depends(current_actor)):
        repo = ct(request).repo
        if body.status == "completed":
            res = await repo.complete_task(str(task_id), actor.id, None)
            result = res.get("result")
            if result == "completed":
                for nid in res.get("completion_notice_ids") or []:  # creator + reporting manager
                    await ct(request).notifier.send_now(nid)
                return res["task"]
            if result == "unauthorized":
                raise fail("not_found")
            if result in ("already_completed", "cancelled"):
                raise fail("task_closed")
            raise fail("not_found")
        res = await repo.web_set_progress(actor.id, str(task_id), body.status)
        if not res.get("ok"):
            raise fail(res.get("error"))
        return res["task"]

    @api.post("/tasks/{task_id}/cancel")
    async def cancel_task(task_id: UUID, body: TaskCancel, request: Request, actor: Actor = Depends(current_actor)):
        res = await ct(request).repo.web_cancel_task(actor.id, str(task_id), body.reason)
        if not res.get("ok"):
            raise fail(res.get("error"))
        return res["task"]

    @api.get("/assignable")
    async def assignable(request: Request, actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_assignable(actor.id)

    # -------------------------------------------------------------- dashboard / monitoring / reports
    @api.get("/dashboard")
    async def dashboard(request: Request, filters: dict = Depends(filters_dep), actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_dashboard(actor.id, filters)

    @api.get("/notifications")
    async def notifications(request: Request, kind: Literal["all", "reminder", "escalation", "assignment", "completion"] = "all",
                            status: Literal["queued", "sending", "sent", "delivered", "read", "failed",
                                            "cancelled", "skipped"] | None = None,
                            task_id: UUID | None = None, date_from: date | None = None, date_to: date | None = None,
                            limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
                            actor: Actor = Depends(current_actor)):
        tz = ct(request).settings.timezone
        f = {"kind": kind, "status": status, "task_id": str(task_id) if task_id else None,
             "date_from": _day_start(date_from, tz) if date_from else None,
             "date_to": _day_start(date_to + timedelta(days=1), tz) if date_to else None}
        return await ct(request).repo.web_list_notifications(actor.id, {k: v for k, v in f.items() if v},
                                                             limit, offset)

    @api.get("/reports")
    async def report(request: Request, group: GROUPS = "client", filters: dict = Depends(filters_dep),
                     actor: Actor = Depends(current_actor)):
        c = ct(request)
        return {"group": group, "rows": await c.repo.web_report(actor.id, group, filters, c.settings.timezone)}

    @api.get("/reports/export.csv")
    async def export_report(request: Request, group: GROUPS = "client", filters: dict = Depends(filters_dep),
                            actor: Actor = Depends(current_actor)):
        c = ct(request)
        data = await c.repo.web_report(actor.id, group, filters, c.settings.timezone)
        rows = [["Group", "Total", "Completed", "Pending", "Not Started", "In Progress", "Overdue", "Cancelled",
                 "Completed On Time", "Completed Late", "Completion Rate %", "Avg Completion Hours",
                 "Reminders Sent", "Escalations Sent"]]
        for r in data:
            rows.append([r["label"], r["total"], r["completed"], r["pending"], r["not_started"], r["in_progress"],
                         r["overdue"], r["cancelled"], r["completed_on_time"], r["completed_late"],
                         r["completion_rate"] if r["completion_rate"] is not None else "",
                         r["avg_completion_hours"] if r["avg_completion_hours"] is not None else "",
                         r["reminders_sent"], r["escalations_sent"]])
        return _csv(rows, f"report-{group}.csv")

    # -------------------------------------------------------------- people
    @api.get("/employees")
    async def employees(request: Request, include_inactive: bool = False, actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_list_employees(actor.id, include_inactive and actor.is_admin)

    async def _save_employee(request: Request, actor: Actor, body: EmployeeIn, emp_id: str | None):
        data = body.model_dump(mode="json")
        if emp_id:
            data["id"] = emp_id
        res = await ct(request).repo.web_upsert_employee(actor.id, data)
        if not res.get("ok"):
            raise fail(res.get("error"), res.get("detail"))
        return res["employee"]

    @api.post("/employees", status_code=201)
    async def create_employee(body: EmployeeIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_employee(request, actor, body, None)

    @api.put("/employees/{emp_id}")
    async def update_employee(emp_id: UUID, body: EmployeeIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_employee(request, actor, body, str(emp_id))

    @api.post("/employees/{emp_id}/login")
    async def set_login(emp_id: UUID, body: LoginIn, request: Request, actor: Actor = Depends(admin_only)):
        """Create the employee's login (or reset its password). The Admin shares the password with them."""
        c = ct(request)
        emp = next((e for e in await c.repo.web_list_employees(actor.id, True) if e["id"] == str(emp_id)), None)
        if not emp:
            raise fail("not_found")
        if not emp.get("email"):
            raise HTTPException(400, detail={"code": "email_required", "message": "Add an email address first."})
        try:
            uid = await c.auth.create_login(emp["email"], body.password)
        except AuthError as exc:
            raise HTTPException(502, detail={"code": "auth_error", "message": str(exc)[:300]})
        await c.repo.web_link_auth(actor.id, str(emp_id), uid)
        return {"ok": True}

    # -------------------------------------------------------------- clients
    @api.get("/clients")
    async def clients(request: Request, include_inactive: bool = False, actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_list_clients(actor.id, include_inactive)

    async def _save_client(request: Request, actor: Actor, body: ClientIn, client_id: str | None):
        data = body.model_dump(mode="json")
        if client_id:
            data["id"] = client_id
        res = await ct(request).repo.web_upsert_client(actor.id, data)
        if not res.get("ok"):
            raise fail(res.get("error"), res.get("detail"))
        return res["client"]

    @api.post("/clients", status_code=201)
    async def create_client(body: ClientIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_client(request, actor, body, None)

    @api.put("/clients/{client_id}")
    async def update_client(client_id: UUID, body: ClientIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_client(request, actor, body, str(client_id))

    # -------------------------------------------------------------- login accounts (Admin)
    @api.get("/employees/credentials")
    async def credentials(request: Request, actor: Actor = Depends(admin_only)):
        """Login facts for each employee. Passwords and password hashes are never read or returned."""
        c = ct(request)
        emps = await c.repo.web_list_employees(actor.id, True)
        try:
            logins = await c.auth.list_logins()
            auth_ok = True
        except Exception:
            log.exception("Could not list logins")
            logins, auth_ok = {}, False
        by_email = {(v.get("email") or "").lower(): v for v in logins.values()}
        events = await c.repo.web_login_events(actor.id)
        rows = []
        for e in emps:
            info = by_email.get((e.get("email") or "").lower()) if e.get("email") else None
            ev = events.get(e["id"]) or {}
            rows.append({
                "id": e["id"], "name": e["name"], "email": e.get("email"),
                "role": e["role"], "role_label": ROLE_LABELS.get(e["role"], e["role"]),
                "designation": e.get("designation"), "is_active": e["is_active"], "has_login": e.get("has_login"),
                "login_created_at": (info or {}).get("created_at"),
                "last_sign_in_at": (info or {}).get("last_sign_in_at"),
                "email_confirmed": bool((info or {}).get("email_confirmed_at")),
                "login_blocked": bool((info or {}).get("banned_until")),
                "must_change_password": bool(e.get("must_change_password")),
                "last_password_reset_at": ev.get("last_password_reset_at"),
                "last_reset_email_at": ev.get("last_reset_email_at"),
            })
        return {"rows": rows, "auth_available": auth_ok}

    async def _employee_for_login(request: Request, actor: Actor, emp_id: UUID) -> dict:
        emp = next((e for e in await ct(request).repo.web_list_employees(actor.id, True) if e["id"] == str(emp_id)), None)
        if not emp:
            raise fail("not_found")
        if not emp.get("email"):
            raise HTTPException(400, detail={"code": "email_required", "message": "Add an email address first."})
        if not emp.get("is_active"):
            raise HTTPException(400, detail={"code": "inactive", "message": "Activate the employee first."})
        return emp

    @api.post("/employees/{emp_id}/temporary-password")
    async def temp_password(emp_id: UUID, request: Request, actor: Actor = Depends(admin_only)):
        """Creates or resets the login with a random temporary password, returned ONCE to the Admin.
        The employee must choose a new password at their next login. Nothing is stored in plain text."""
        c = ct(request)
        emp = await _employee_for_login(request, actor, emp_id)
        password = temporary_password()
        try:
            uid = await c.auth.create_login(emp["email"], password)
        except AuthError as exc:
            raise HTTPException(502, detail={"code": "auth_error", "message": str(exc)[:300]})
        await c.repo.web_link_auth(actor.id, str(emp_id), uid)
        await c.repo.web_set_must_change(actor.id, str(emp_id), True)
        log.info("Temporary password issued for employee %s by %s", emp_id, actor.id)
        return JSONResponse({"ok": True, "email": emp["email"], "temporary_password": password},
                            headers={"Cache-Control": "no-store"})

    @api.post("/employees/{emp_id}/reset-email")
    async def reset_email(emp_id: UUID, request: Request, actor: Actor = Depends(admin_only)):
        """Supabase emails the employee a secure link to choose a new password."""
        c = ct(request)
        emp = await _employee_for_login(request, actor, emp_id)
        if not emp.get("has_login"):
            raise HTTPException(400, detail={"code": "no_login",
                                             "message": "This employee has no login yet. Use a temporary password first."})
        redirect = (c.settings.public_app_url or "").rstrip("/") + "/reset-password" if c.settings.public_app_url else None
        try:
            await c.auth.send_reset_email(emp["email"], redirect)
        except AuthError as exc:
            raise HTTPException(502, detail={"code": "auth_error", "message": str(exc)[:300]})
        await c.repo.web_log_login_event(actor.id, str(emp_id), "reset_email_sent")
        return {"ok": True, "email": emp["email"]}

    # -------------------------------------------------------------- client outlets
    @api.get("/outlets")
    async def outlets(request: Request, client_id: UUID | None = None, include_inactive: bool = False,
                      actor: Actor = Depends(current_actor)):
        return await ct(request).repo.web_list_outlets(actor.id, str(client_id) if client_id else None,
                                                       include_inactive and actor.is_admin)

    async def _save_outlet(request: Request, actor: Actor, body: OutletIn, outlet_id: str | None):
        data = body.model_dump(mode="json")
        if outlet_id:
            data["id"] = outlet_id
        res = await ct(request).repo.web_upsert_outlet(actor.id, data)
        if not res.get("ok"):
            raise fail(res.get("error"), res.get("detail"))
        return res["outlet"]

    @api.post("/outlets", status_code=201)
    async def create_outlet(body: OutletIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_outlet(request, actor, body, None)

    @api.put("/outlets/{outlet_id}")
    async def update_outlet(outlet_id: UUID, body: OutletIn, request: Request, actor: Actor = Depends(admin_only)):
        return await _save_outlet(request, actor, body, str(outlet_id))

    @api.post("/clients/import")
    async def import_outlets(body: ImportIn, request: Request, actor: Actor = Depends(admin_only)):
        res = await ct(request).repo.web_import_outlets(actor.id, [r.model_dump() for r in body.rows])
        if not res.get("ok"):
            raise fail(res.get("error"))
        return res

    # -------------------------------------------------------------- settings (read-only)
    @api.get("/settings")
    async def settings(request: Request, actor: Actor = Depends(admin_only)):
        c = ct(request)
        s = c.settings
        # Who can actually receive WhatsApp right now (Test mode only sends to TEST_ALLOWED_RECIPIENTS).
        blocked: list[str] = []
        if not s.is_production and not s.dry_run:
            allowed = s.allowed_recipients
            blocked = sorted(e["name"] for e in await c.repo.web_list_employees(actor.id, False)
                             if e.get("whatsapp_number") and e["whatsapp_number"] not in allowed)
        delivery = {"test_mode": not s.is_production, "allowed_count": len(s.allowed_recipients),
                    "blocked_employees": blocked}
        return {
            "delivery": delivery,
            "environment": s.app_env, "timezone": s.timezone, "org_name": s.org_name,
            "app_url": s.public_app_url, "database": await c.repo.web_settings(),
            "workflow": {"reminder_1_minutes": s.reminder_1_minutes, "reminder_2_minutes": s.reminder_2_minutes,
                         "reminder_3_minutes": s.reminder_3_minutes, "escalation_minutes": s.escalation_minutes,
                         "reference": "start time (never before the task was created)",
                         "scheduler": "Supabase pg_cron, every 5 minutes"},
            "whatsapp": {"template_mode": s.template_mode, "template_language": s.template_language,
                         "templates": {k: v.name for k, v in TEMPLATES.items()},
                         "whatsapp_task_creation": s.whatsapp_task_creation,
                         "done_replies": True, "groups_enabled": s.groups_enabled,
                         "dry_run": s.dry_run, "max_send_attempts": s.max_send_attempts},
        }

    return api
