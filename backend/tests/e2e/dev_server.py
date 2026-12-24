"""Local end-to-end runner: the real FastAPI app + built web app, a local Postgres (via the same SQL
functions the Supabase API calls) and the mock auth server. DRY_RUN: no real WhatsApp messages.

    cd backend; TEST_DATABASE_URL=postgresql://postgres:pg@localhost/ftm_e2e python -m tests.e2e.dev_server
"""
from __future__ import annotations

import os
import threading

import uvicorn

from tests.conftest import PsycopgRpc, make_settings


def main():
    db = os.environ["TEST_DATABASE_URL"]
    threading.Thread(target=lambda: uvicorn.run("tests.e2e.mock_gotrue:app", host="127.0.0.1", port=9999,
                                                log_level="warning"), daemon=True).start()
    from app.db import Repository
    from app.main import build_container, create_app
    settings = make_settings(supabase_url="http://127.0.0.1:9999", supabase_service_key="local-service-key",
                             supabase_publishable_key="local-publishable-key", dry_run=True,
                             whatsapp_task_creation=False, public_app_url="http://127.0.0.1:8000")
    app = create_app(lambda: build_container(settings, Repository(PsycopgRpc(db))))
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")


if __name__ == "__main__":
    main()
