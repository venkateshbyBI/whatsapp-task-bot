"""Meta WhatsApp Cloud API client: send text / template / interactive list, verify signatures."""
from __future__ import annotations

import hashlib
import hmac
import logging
import uuid
from dataclasses import dataclass

import httpx

from app.config import Settings

log = logging.getLogger("whatsapp")

# Graph/WhatsApp error codes worth retrying later (rate limits, temporary/unknown errors).
RETRYABLE_CODES = {1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131056, 133004}
WINDOW_CLOSED_CODES = {131047}   # free-form outside the 24h window -> use a template instead


@dataclass
class SendResult:
    ok: bool
    wa_message_id: str | None = None
    error: str | None = None
    error_code: int | None = None
    retryable: bool = False
    window_closed: bool = False


def mask(number: str | None) -> str:
    n = number or ""
    return f"…{n[-4:]}" if len(n) > 4 else n


def verify_signature(raw_body: bytes, header_value: str | None, app_secret: str) -> bool:
    """Meta signs every webhook: X-Hub-Signature-256: sha256=<HMAC-SHA256(app_secret, raw body)>."""
    if not header_value or not header_value.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header_value.removeprefix("sha256="))


class WhatsAppClient:
    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None):
        self.s = settings
        self._http = http or httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=5.0))

    async def aclose(self) -> None:
        await self._http.aclose()

    # ---------------------------------------------------------------- public API
    async def send_text(self, to: str, body: str) -> SendResult:
        return await self._send(to, {"type": "text", "text": {"preview_url": False, "body": body[:4096]}})

    async def send_template(self, to: str, name: str, params: list[str]) -> SendResult:
        component = {"type": "body", "parameters": [{"type": "text", "text": _param(p)} for p in params]}
        return await self._send(to, {"type": "template", "template": {
            "name": name, "language": {"code": self.s.template_language}, "components": [component]}})

    async def send_list(self, to: str, body: str, button: str,
                        rows: list[tuple[str, str, str]], header: str | None = None) -> SendResult:
        """Interactive list (inside the 24h window only). rows: (id, title<=24, description<=72)."""
        interactive: dict = {
            "type": "list",
            "body": {"text": body[:4096]},
            "action": {"button": button[:20], "sections": [{
                "title": "Pending tasks",
                "rows": [{"id": rid[:200], "title": title[:24], "description": desc[:72]}
                         for rid, title, desc in rows[:10]]}]},
        }
        if header:
            interactive["header"] = {"type": "text", "text": header[:60]}
        return await self._send(to, {"type": "interactive", "interactive": interactive})

    async def send_group_text(self, group_id: str, body: str) -> SendResult:
        return await self._send(group_id, {"type": "text", "text": {"body": body[:4096]}}, group=True)

    # ---------------------------------------------------------------- internals
    async def _send(self, to: str, content: dict, group: bool = False) -> SendResult:
        if not group and not self.s.is_production and not self.s.dry_run:
            if to not in self.s.allowed_recipients:
                log.warning("Blocked send to %s: not in TEST_ALLOWED_RECIPIENTS", mask(to))
                return SendResult(False, error="blocked: recipient not in TEST_ALLOWED_RECIPIENTS")
        if self.s.dry_run:
            fake = f"dryrun.{uuid.uuid4().hex}"
            log.info("[DRY_RUN] to=%s content=%s", mask(to), content)
            return SendResult(True, wa_message_id=fake)

        payload = {"messaging_product": "whatsapp", "recipient_type": "group" if group else "individual",
                   "to": to, **content}
        headers = {"Authorization": f"Bearer {self.s.whatsapp_access_token.get_secret_value()}"}
        try:
            r = await self._http.post(self.s.graph_messages_url, json=payload, headers=headers)
        except httpx.HTTPError as exc:
            log.warning("Graph API network error to %s: %s", mask(to), exc)
            return SendResult(False, error=f"network: {exc}", retryable=True)

        if r.status_code < 400:
            try:
                wa_id = r.json()["messages"][0]["id"]
            except (ValueError, KeyError, IndexError):
                wa_id = None
            return SendResult(True, wa_message_id=wa_id)

        code, message = None, r.text[:500]
        try:
            err = r.json().get("error", {})
            code = err.get("code")
            details = (err.get("error_data") or {}).get("details")
            message = f"{code} {err.get('message', '')}" + (f" ({details})" if details else "")
        except ValueError:
            pass
        retryable = r.status_code in (429, 500, 502, 503, 504) or code in RETRYABLE_CODES
        log.error("Graph API %s to %s: %s", r.status_code, mask(to), message)
        return SendResult(False, error=message, error_code=code, retryable=retryable,
                          window_closed=code in WINDOW_CLOSED_CODES)


def _param(value: str) -> str:
    """Template parameters may not contain newlines, tabs or 4+ consecutive spaces."""
    text = " ".join(str(value).split())
    return text[:1000] or "-"
