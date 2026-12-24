"""FastAPI application: Meta webhook, scheduler trigger, health checks and test-only admin tools."""
from __future__ import annotations

import hmac
import logging
import os
import pathlib
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Callable

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import __version__
from app.auth import AuthProvider, SupabaseAuth
from app.config import Settings, get_settings
from app.db import Repository, SupabaseRpc
from app.notifier import Notifier
from app.parser import Inbound
from app.scheduler import Scheduler
from app.tasks import InboundService
from app.timeutil import now_utc
from app.web import build_router
from app.whatsapp import WhatsAppClient, verify_signature

log = logging.getLogger("main")

WEB_DIST = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "dist"   # repo/frontend/dist
# Never answered with the web app shell (e.g. /docs must stay 404 in production).
BACKEND_ONLY = {"docs", "redoc", "openapi.json", "webhook", "trigger-reminders", "admin", "health", "api"}


class SimulateAge(BaseModel):
    ref: str = Field(..., examples=["T-0001"])
    minutes: int = Field(..., ge=0, le=10080, examples=[65])


class FakeInbound(BaseModel):
    from_number: str = Field(..., examples=["919800000001"])
    text: str = Field(..., examples=["TASK @Ravi Create beta report"])


@dataclass
class Container:
    settings: Settings
    repo: Repository
    wa: WhatsAppClient
    notifier: Notifier
    inbound: InboundService
    scheduler: Scheduler
    auth: AuthProvider


def build_container(settings: Settings | None = None, repo: Repository | None = None,
                    wa: WhatsAppClient | None = None, auth: AuthProvider | None = None) -> Container:
    s = settings or get_settings()
    repo = repo or Repository(SupabaseRpc(s.supabase_url, s.supabase_service_key.get_secret_value()))
    wa = wa or WhatsAppClient(s)
    notifier = Notifier(repo, wa, s)
    inbound = InboundService(repo, wa, notifier, s)
    auth = auth or SupabaseAuth(s.supabase_url, s.supabase_service_key.get_secret_value(), s.auth_cache_seconds)
    return Container(s, repo, wa, notifier, inbound, Scheduler(repo, notifier, s, inbound), auth)


def create_app(container_factory: Callable[[], Container] = build_container) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        container = container_factory()
        logging.basicConfig(level=container.settings.log_level.upper(),
                            format="%(asctime)s %(levelname)s %(name)s: %(message)s")
        app.state.container = container
        log.info("Started in APP_ENV=%s (time_scale=%s, dry_run=%s)", container.settings.app_env,
                 container.settings.time_scale, container.settings.dry_run)
        yield
        await container.wa.aclose()

    # Interactive API docs are a test convenience: switched off in production.
    prod = os.getenv("APP_ENV", "test").strip().lower() == "production"
    app = FastAPI(title="WhatsApp Task Automation API", version=__version__, lifespan=lifespan,
                  docs_url=None if prod else "/docs", redoc_url=None if prod else "/redoc",
                  openapi_url=None if prod else "/openapi.json")

    def c(request: Request) -> Container:
        return request.app.state.container

    # ------------------------------------------------------------ health
    @app.get("/api/info")
    async def info(ct: Container = Depends(c)):
        return {"service": "whatsapp-task-bot", "version": __version__, "env": ct.settings.app_env}

    @app.get("/health")
    async def health():
        return {"status": "ok", "time": now_utc().isoformat()}

    @app.get("/health/ready")
    async def ready(ct: Container = Depends(c)):
        try:
            await ct.repo.get_directory()
            return {"status": "ok", "database": "ok"}
        except Exception as exc:
            log.exception("Readiness check failed")
            raise HTTPException(503, detail=f"database unavailable: {type(exc).__name__}")

    # ------------------------------------------------------------ Meta webhook
    @app.get("/webhook")
    async def verify_webhook(
        ct: Container = Depends(c),
        mode: str | None = Query(None, alias="hub.mode"),
        token: str | None = Query(None, alias="hub.verify_token"),
        challenge: str | None = Query(None, alias="hub.challenge"),
    ):
        expected = ct.settings.meta_verify_token.get_secret_value()
        if mode == "subscribe" and token and hmac.compare_digest(token, expected):
            return PlainTextResponse(challenge or "")
        raise HTTPException(403, detail="verification failed")

    @app.post("/webhook")
    async def receive_webhook(request: Request, background: BackgroundTasks, ct: Container = Depends(c),
                              x_hub_signature_256: str | None = Header(None)):
        raw = await request.body()
        if not verify_signature(raw, x_hub_signature_256, ct.settings.meta_app_secret.get_secret_value()):
            log.warning("Rejected webhook: bad signature")
            raise HTTPException(401, detail="invalid signature")
        try:
            payload = await request.json()
        except ValueError:
            raise HTTPException(400, detail="invalid JSON")
        background.add_task(ct.inbound.handle_payload, payload)   # respond 200 to Meta immediately
        return {"status": "received"}

    # ------------------------------------------------------------ scheduler (pg_cron)
    @app.post("/trigger-reminders")
    async def trigger_reminders(ct: Container = Depends(c), x_cron_secret: str | None = Header(None)):
        if not x_cron_secret or not hmac.compare_digest(x_cron_secret, ct.settings.cron_secret.get_secret_value()):
            raise HTTPException(401, detail="unauthorized")
        return await ct.scheduler.run()

    # ------------------------------------------------------------ admin (TEST ONLY)
    def admin(ct: Container = Depends(c), x_admin_token: str | None = Header(None)) -> Container:
        token = ct.settings.admin_token.get_secret_value()
        if ct.settings.is_production or not token:
            raise HTTPException(404, detail="not found")
        if not x_admin_token or not hmac.compare_digest(x_admin_token, token):
            raise HTTPException(401, detail="unauthorized")
        return ct

    @app.post("/admin/simulate-age")
    async def simulate_age(body: SimulateAge, ct: Container = Depends(admin)):
        return await ct.repo.simulate_age(body.ref, body.minutes)

    @app.post("/admin/run-scheduler")
    async def admin_run_scheduler(ct: Container = Depends(admin)):
        return await ct.scheduler.run()

    @app.get("/admin/pending")
    async def admin_pending(ct: Container = Depends(admin)):
        return await ct.repo.pending_overview()

    @app.post("/admin/inbound-text")
    async def admin_inbound_text(body: FakeInbound, ct: Container = Depends(admin)):
        """Process a text as if it arrived from WhatsApp (no phone needed). Replies still go to WhatsApp."""
        msg = {"id": f"wamid.ADMIN.{now_utc().timestamp()}", "from": body.from_number,
               "timestamp": str(int(now_utc().timestamp())), "type": "text", "text": {"body": body.text}}
        await ct.inbound.handle_message(Inbound.from_webhook(msg))
        return {"status": "processed", "wa_message_id": msg["id"]}

    # ------------------------------------------------------------ web app (API + built frontend)
    app.include_router(build_router())

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    async def api_not_found(rest: str):
        return JSONResponse({"detail": {"code": "not_found", "message": "Unknown API route."}}, status_code=404)

    index = WEB_DIST / "index.html"
    if (WEB_DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    async def root(ct: Container = Depends(c)):
        if index.is_file():
            return FileResponse(index, headers={"Cache-Control": "no-cache"})
        return {"service": "whatsapp-task-bot", "version": __version__, "env": ct.settings.app_env}

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        """Any other page (e.g. /tasks/123) is a web-app route: serve the app shell."""
        if path.split("/", 1)[0] in BACKEND_ONLY:
            raise HTTPException(404, detail="not found")
        file = (WEB_DIST / path).resolve()
        if file.is_file() and WEB_DIST.resolve() in file.parents:
            return FileResponse(file)
        if index.is_file():
            return FileResponse(index, headers={"Cache-Control": "no-cache"})
        raise HTTPException(404, detail="not found")

    return app


app = create_app()
