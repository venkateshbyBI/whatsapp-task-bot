"""Settings loaded from environment variables (and .env / .env.<APP_ENV> files locally).

APP_ENV=test|production selects the configuration. Production refuses test-only features.
"""
from __future__ import annotations

import os
import pathlib
from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_APP_ENV = os.getenv("APP_ENV", "test").strip().lower()
_REPO = pathlib.Path(__file__).resolve().parents[2]      # project root, where .env.test lives


class Settings(BaseSettings):
    # Later files override earlier ones; real environment variables override both. The project root is
    # checked first, then the current folder, so it works when started from the root or from backend/.
    model_config = SettingsConfigDict(
        env_file=(_REPO / ".env", _REPO / f".env.{_APP_ENV}", ".env", f".env.{_APP_ENV}"),
        env_file_encoding="utf-8", extra="ignore"
    )

    app_env: Literal["test", "production"] = "test"

    # ---- Meta WhatsApp Cloud API
    whatsapp_access_token: SecretStr
    whatsapp_phone_number_id: str
    whatsapp_business_account_id: str = ""
    meta_app_secret: SecretStr
    meta_verify_token: SecretStr
    graph_api_version: str = "v24.0"

    # ---- Supabase
    supabase_url: str
    supabase_service_key: SecretStr          # service_role key or sb_secret_... key (server only)
    # Publishable (anon) key: safe in the browser, used ONLY for login / forgot password in the web app.
    supabase_publishable_key: str = ""

    # ---- Web app
    public_app_url: str = ""                 # e.g. https://whatsapp-task-bot-production-xxxx.up.railway.app
    org_name: str = "Foresight Consulting"
    auth_cache_seconds: int = 60             # how long a verified login token is trusted before re-checking

    # ---- Endpoint protection
    cron_secret: SecretStr = Field(..., min_length=24)
    admin_token: SecretStr = SecretStr("")   # test-only admin endpoints; empty = disabled

    # ---- Workflow timing (minutes after task creation)
    reminder_1_minutes: int = 60
    reminder_2_minutes: int = 120
    reminder_3_minutes: int = 180
    escalation_minutes: int = 240
    time_scale: float = 1.0                  # TEST ONLY: 60 => 1 hour of workflow = 1 minute

    # ---- Delivery
    template_mode: Literal["auto", "always", "never"] = "auto"
    template_language: str = "en"
    window_safety_minutes: int = 30          # treat the 24h window as closed this long before expiry
    max_send_attempts: int = 5
    retry_base_seconds: int = 60             # backoff: base, 2x, 4x, ...
    scheduler_batch_size: int = 50
    scheduler_time_budget_seconds: int = 20
    lease_seconds: int = 120
    recovery_min_age_seconds: int = 300      # unprocessed inbound messages older than this are retried
    recovery_batch_size: int = 20

    # ---- Behaviour
    tl_confirmation: bool = True
    # Tasks are created in the web app. true = leaders can still create tasks by WhatsApp message.
    whatsapp_task_creation: bool = False
    groups_enabled: bool = False             # enable only with an Official Business Account
    default_country_code: str = "91"
    timezone: str = "Asia/Kolkata"
    log_level: str = "INFO"

    # ---- Test safety
    test_allowed_recipients: str = ""        # comma-separated numbers; required in test (unless dry_run)
    dry_run: bool = False                    # log messages instead of calling Meta

    @model_validator(mode="after")
    def _guards(self) -> "Settings":
        if self.app_env == "production":
            if self.time_scale != 1.0:
                raise ValueError("TIME_SCALE must be 1 in production")
            if self.dry_run:
                raise ValueError("DRY_RUN is not allowed in production")
        else:
            if not self.dry_run and not self.allowed_recipients:
                raise ValueError("TEST_ALLOWED_RECIPIENTS is required in test (or set DRY_RUN=true)")
        if not (self.reminder_1_minutes < self.reminder_2_minutes
                < self.reminder_3_minutes < self.escalation_minutes):
            raise ValueError("Thresholds must increase: reminder_1 < reminder_2 < reminder_3 < escalation")
        if self.time_scale <= 0:
            raise ValueError("TIME_SCALE must be > 0")
        return self

    # ---- derived values
    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def allowed_recipients(self) -> set[str]:
        return {"".join(c for c in n if c.isdigit()) for n in self.test_allowed_recipients.split(",") if n.strip()}

    def scaled(self, minutes: int) -> int:
        return max(1, round(minutes / self.time_scale))

    @property
    def thresholds(self) -> dict[str, int]:
        return {
            "p_reminder_1_min": self.scaled(self.reminder_1_minutes),
            "p_reminder_2_min": self.scaled(self.reminder_2_minutes),
            "p_reminder_3_min": self.scaled(self.reminder_3_minutes),
            "p_escalation_min": self.scaled(self.escalation_minutes),
        }

    @property
    def graph_messages_url(self) -> str:
        return f"https://graph.facebook.com/{self.graph_api_version}/{self.whatsapp_phone_number_id}/messages"


@lru_cache
def get_settings() -> Settings:
    return Settings()
