"""Test harness.

- Unit tests (parser, signature, messages, config) run anywhere.
- Integration tests run the real FastAPI app against a REAL Postgres with the project's SQL
  migrations; only Meta's Graph API is mocked. Set TEST_DATABASE_URL to an EMPTY, throwaway
  database (it is wiped). Never point it at your Supabase test/production project.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import itertools
import json
import os
import pathlib
from typing import Any

import httpx
import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]          # backend/
MIGRATIONS_DIR = ROOT / "database" / "migrations"
SEEDS_DIR = ROOT / "database" / "seeds"
DB_URL = os.getenv("TEST_DATABASE_URL", "")
MIGRATIONS = [MIGRATIONS_DIR / f for f in (
    "002_schema.sql", "003_functions.sql", "004_views.sql", "005_security.sql",
    "007_groups_and_recovery.sql", "008_task_management.sql", "009_client_outlets_logins.sql", "010_completion_notices.sql", "011_assignment_confirmation.sql", "012_escalation_and_progress.sql", "013_deadline_reminders_self_escalation.sql")] + [SEEDS_DIR / "seed_test.sql"]

ARUN, ADMIN, RAVI, PRIYA, KARTHIK = ("919800000001", "919800000002", "919800000003",
                                     "919800000004", "919800000005")
APP_SECRET = "test-app-secret"
CRON = "test-cron-secret-0123456789abcdef"
ADMIN_TOKEN = "test-admin-token"

requires_db = pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set")


# ------------------------------------------------------------------ settings
def make_settings(**overrides):
    from app.config import Settings
    base = dict(
        app_env="test", whatsapp_access_token="test-token", whatsapp_phone_number_id="123456",
        meta_app_secret=APP_SECRET, meta_verify_token="verify-me", supabase_url="http://unused",
        supabase_service_key="unused", cron_secret=CRON, admin_token=ADMIN_TOKEN,
        test_allowed_recipients=",".join([ARUN, ADMIN, RAVI, PRIYA, KARTHIK]),
        retry_base_seconds=0, window_safety_minutes=30,
        whatsapp_task_creation=True,       # the original WhatsApp-message tests create tasks this way
    )
    base.update(overrides)
    return Settings(_env_file=None, **base)


# ------------------------------------------------------------------ database transport
class PsycopgRpc:
    """Calls the same Postgres functions Supabase RPC would call."""

    def __init__(self, url: str):
        self.url = url

    async def call(self, fn: str, params: dict[str, Any]) -> Any:
        import psycopg
        args = ", ".join(f"{k} => %({k})s" for k in params)
        values = {k: (json.dumps(v) if isinstance(v, (dict, list)) else v) for k, v in params.items()}
        async with await psycopg.AsyncConnection.connect(self.url, autocommit=True) as conn:
            cur = await conn.execute(f"select public.{fn}({args})::text", values)
            row = await cur.fetchone()
        return None if row is None or row[0] is None else json.loads(row[0])


def sql(query: str, *args) -> list[tuple]:
    import psycopg
    with psycopg.connect(DB_URL, autocommit=True) as conn:
        cur = conn.execute(query, args or None)
        return cur.fetchall() if cur.description else []


@pytest.fixture(scope="session")
def database():
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    if "supabase" in DB_URL:
        pytest.exit("Refusing to wipe a Supabase database. Use a local throwaway Postgres.")
    import psycopg
    with psycopg.connect(DB_URL, autocommit=True) as conn:
        conn.execute("drop schema if exists public cascade; create schema public;")
        conn.execute("""do $$ begin
            if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
            if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
            if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
            end $$;""")
        # Supabase provides auth.uid(); a local stand-in reads the same request setting.
        conn.execute((ROOT / "tests" / "auth_stub.sql").read_text())
        for f in MIGRATIONS:
            conn.execute(f.read_text())
    return DB_URL

@pytest.fixture
def clean_db(database):
    sql("truncate public.task_activity_logs, public.whatsapp_messages, public.task_notifications, "
        "public.tasks, public.authorized_groups, public.client_outlets, public.clients restart identity cascade")
    sql("delete from public.employees where whatsapp_number not in (%s, %s, %s, %s, %s)",
        ARUN, ADMIN, RAVI, PRIYA, KARTHIK)
    sql("update public.employees set email = null, auth_user_id = null, is_active = true, must_change_password = false")
    sql("update public.employees set role = 'team_leader', team_leader_id = null where whatsapp_number = %s", ARUN)
    sql("update public.employees set role = 'admin', team_leader_id = null where whatsapp_number = %s", ADMIN)
    sql("update public.employees set role = 'employee', team_leader_id = (select id from public.employees "
        "where whatsapp_number = %s) where whatsapp_number in (%s, %s, %s)", ARUN, RAVI, PRIYA, KARTHIK)
    sql("alter sequence public.task_short_ref_seq restart with 1")
    sql("update public.employees set last_inbound_at = null")
    sql("update public.app_settings set value = 'test' where key = 'environment'")
    return database


# ------------------------------------------------------------------ fake Meta Graph API
class FakeGraph:
    def __init__(self):
        self.sent: list[dict] = []
        self.failures: dict[str, list[tuple[int, dict]]] = {}
        self._ids = itertools.count(1)

    def fail_next(self, number: str, status: int = 500, code: int = 131000, times: int = 1):
        self.failures.setdefault(number, []).extend([(status, {"error": {"code": code, "message": "boom"}})] * times)

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        queue = self.failures.get(body["to"])
        if queue:
            status, err = queue.pop(0)
            return httpx.Response(status, json=err)
        wa_id = f"wamid.OUT.{next(self._ids)}"
        self.sent.append({**body, "wa_id": wa_id})
        return httpx.Response(200, json={"messaging_product": "whatsapp", "messages": [{"id": wa_id}]})

    # helpers
    def to(self, number: str) -> list[dict]:
        return [m for m in self.sent if m["to"] == number]

    @staticmethod
    def text_of(m: dict) -> str:
        if m["type"] == "text":
            return m["text"]["body"]
        if m["type"] == "template":
            return m["template"]["name"] + " " + " | ".join(
                p["text"] for p in m["template"]["components"][0]["parameters"])
        if m["type"] == "interactive":
            return m["interactive"]["body"]["text"]
        return ""


@pytest.fixture
def graph():
    return FakeGraph()


class FakeAuth:
    """Stands in for Supabase Auth: token 'tok:<email>' logs in as that email."""

    def __init__(self):
        self.logins: dict[str, str] = {}          # email -> auth user id
        self.passwords: dict[str, str] = {}

    def uid(self, email: str) -> str:
        import uuid
        return self.logins.setdefault(email.lower(), str(uuid.uuid5(uuid.NAMESPACE_URL, email.lower())))

    async def verify(self, token: str):
        from app.auth import AuthUser
        if not token.startswith("tok:"):
            return None
        email = token[4:]
        return AuthUser(id=self.uid(email), email=email)

    async def create_login(self, email: str, password: str) -> str:
        self.passwords[email.lower()] = password
        return self.uid(email)

    async def set_password(self, auth_user_id: str, password: str) -> None:
        pass

    async def find_login(self, email: str):
        return self.logins.get(email.lower())

    async def list_logins(self):
        return {uid: {"auth_user_id": uid, "email": email, "created_at": "2026-12-01T10:00:00+00:00",
                      "last_sign_in_at": None, "email_confirmed_at": "2026-12-01T10:00:00+00:00",
                      "banned_until": None} for email, uid in self.logins.items()}

    async def send_reset_email(self, email: str, redirect_to):
        self.reset_emails = getattr(self, "reset_emails", []) + [(email, redirect_to)]


@pytest.fixture
def fake_auth():
    return FakeAuth()


@pytest.fixture
def make_client(clean_db, graph, fake_auth):
    from fastapi.testclient import TestClient
    from app.db import Repository
    from app.main import build_container, create_app
    from app.whatsapp import WhatsAppClient

    clients = []

    def _make(**overrides):
        settings = make_settings(**overrides)
        http = httpx.AsyncClient(transport=httpx.MockTransport(graph.handler))
        repo = Repository(PsycopgRpc(clean_db))
        app = create_app(lambda: build_container(settings, repo, WhatsAppClient(settings, http), fake_auth))
        client = TestClient(app)
        client.__enter__()
        clients.append(client)
        return client

    yield _make
    for c in clients:
        c.__exit__(None, None, None)


@pytest.fixture
def client(make_client):
    return make_client()


# ------------------------------------------------------------------ webhook helpers
_msg_counter = itertools.count(1)


def text_payload(from_number: str, text: str, msg_id: str | None = None, group_id: str | None = None) -> dict:
    msg = {"from": from_number, "id": msg_id or f"wamid.IN.{next(_msg_counter)}", "timestamp": str(int(__import__("time").time())),
           "type": "text", "text": {"body": text}}
    if group_id:
        msg["group_id"] = group_id
    return _wrap({"messages": [msg], "contacts": [{"wa_id": from_number, "profile": {"name": "X"}}]})


def interactive_payload(from_number: str, reply_id: str, title: str = "T-0001") -> dict:
    msg = {"from": from_number, "id": f"wamid.IN.{next(_msg_counter)}", "timestamp": str(int(__import__("time").time())),
           "type": "interactive", "interactive": {"type": "list_reply",
                                                  "list_reply": {"id": reply_id, "title": title}}}
    return _wrap({"messages": [msg]})


def status_payload(wa_id: str, status: str, error_code: int | None = None) -> dict:
    st = {"id": wa_id, "status": status, "timestamp": "1796300100", "recipient_id": RAVI}
    if error_code:
        st["errors"] = [{"code": error_code, "title": "failed"}]
    return _wrap({"statuses": [st]})


def _wrap(value: dict) -> dict:
    value = {"messaging_product": "whatsapp",
             "metadata": {"display_phone_number": "15551630501", "phone_number_id": "123456"}, **value}
    return {"object": "whatsapp_business_account",
            "entry": [{"id": "WABA", "changes": [{"field": "messages", "value": value}]}]}


def post_webhook(client, payload: dict, secret: str = APP_SECRET):
    raw = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return client.post("/webhook", content=raw,
                       headers={"X-Hub-Signature-256": sig, "Content-Type": "application/json"})


def run_scheduler(client) -> dict:
    r = client.post("/trigger-reminders", headers={"X-Cron-Secret": CRON})
    assert r.status_code == 200, r.text
    return r.json()


def age(client, ref: str, minutes: int):
    r = client.post("/admin/simulate-age", json={"ref": ref, "minutes": minutes},
                    headers={"X-Admin-Token": ADMIN_TOKEN})
    assert r.status_code == 200 and r.json()["ok"], r.text


def run(coro):
    return asyncio.run(coro)
