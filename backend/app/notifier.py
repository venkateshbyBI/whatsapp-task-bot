"""Delivers one task_notifications row: re-check → choose template/free-form → send → record."""
from __future__ import annotations

import logging
from datetime import timedelta

from app.config import Settings
from app.db import Repository
from app.messages import build_notification
from app.timeutil import now_utc, parse_ts
from app.whatsapp import SendResult, WhatsAppClient, mask

log = logging.getLogger("notifier")


class Notifier:
    def __init__(self, repo: Repository, wa: WhatsAppClient, settings: Settings):
        self.repo, self.wa, self.s = repo, wa, settings

    def window_open(self, recipient: dict | None) -> bool:
        """True if the recipient messaged us recently enough to send free-form (24h window)."""
        last = parse_ts((recipient or {}).get("last_inbound_at"))
        if last is None:
            return False
        return now_utc() < last + timedelta(hours=24) - timedelta(minutes=self.s.window_safety_minutes)

    def _use_template(self, kind: str, recipient: dict | None) -> bool:
        if kind == "completion_ack":
            return False
        if (recipient or {}).get("_force_template"):
            return True          # Meta already refused free-form for this message (131047)
        if self.s.template_mode == "always":
            return True
        if self.s.template_mode == "never":
            return False
        return not self.window_open(recipient)          # auto

    async def send_now(self, notification_id: str) -> str:
        """Claim and deliver a specific queued notification (assignment / completion ack)."""
        notif = await self.repo.claim_notification(notification_id, self.s.lease_seconds)
        if not notif:
            return "not_claimed"
        return await self.deliver(notif)

    async def deliver(self, notif: dict) -> str:
        kind, to = notif["kind"], notif["recipient_number"]
        if not await self.repo.still_valid(notif["id"]):
            log.info("Skip %s for %s: task no longer pending", kind, notif["task"]["short_ref"])
            return "skipped"

        out = build_notification(kind, notif, self.s.timezone)
        recipient = {**(notif.get("recipient") or {}), "_force_template": bool(notif.get("force_template"))}
        use_template = out.template is not None and self._use_template(kind, recipient)

        if use_template:
            result = await self.wa.send_template(to, out.template.name, out.params)
            channel = "template"
        else:
            result = await self.wa.send_text(to, out.text)
            channel = "text"
            # Window closed after all (or never opened): fall back to the approved template once.
            if not result.ok and result.window_closed and out.template is not None:
                result = await self.wa.send_template(to, out.template.name, out.params)
                channel = "template"

        await self._record(notif, result, channel, out.text)
        status = "sent" if result.ok else ("retry" if result.retryable else "failed")
        log.info("%s %s → %s via %s: %s", notif["task"]["short_ref"], kind, mask(to), channel, status)
        return status

    async def _record(self, notif: dict, result: SendResult, channel: str, body: str) -> None:
        await self.repo.record_send_result(
            notif["id"], success=result.ok, wa_message_id=result.wa_message_id, channel=channel,
            error=result.error, retryable=result.retryable, max_attempts=self.s.max_send_attempts,
            backoff_seconds=self.s.retry_base_seconds, body=body)
