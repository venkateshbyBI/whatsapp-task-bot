"""Send a correctly signed fake WhatsApp webhook to your running app (local or Railway).

  python -m scripts.send_test_webhook --url http://127.0.0.1:8000 --from 919800000001 \
      --text "TASK @Ravi Create beta report"

Reads META_APP_SECRET from .env.<APP_ENV> (or pass --secret). Replies still go to real WhatsApp,
limited by TEST_ALLOWED_RECIPIENTS.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import sys
import time
import uuid

import httpx


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8000")
    ap.add_argument("--from", dest="sender", required=True, help="sender number, digits only")
    ap.add_argument("--text", required=True)
    ap.add_argument("--secret", help="Meta app secret (defaults to META_APP_SECRET from settings)")
    ap.add_argument("--message-id", help="reuse an id to test duplicate handling")
    args = ap.parse_args()

    secret = args.secret
    if not secret:
        from app.config import get_settings
        secret = get_settings().meta_app_secret.get_secret_value()

    payload = {"object": "whatsapp_business_account", "entry": [{"id": "TEST", "changes": [{
        "field": "messages", "value": {
            "messaging_product": "whatsapp",
            "metadata": {"display_phone_number": "15550000000", "phone_number_id": "TEST"},
            "contacts": [{"wa_id": args.sender, "profile": {"name": "Tester"}}],
            "messages": [{"from": args.sender, "id": args.message_id or f"wamid.TEST.{uuid.uuid4().hex}",
                          "timestamp": str(int(time.time())), "type": "text",
                          "text": {"body": args.text}}]}}]}]}
    raw = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    r = httpx.post(args.url.rstrip("/") + "/webhook", content=raw,
                   headers={"Content-Type": "application/json", "X-Hub-Signature-256": sig}, timeout=60)
    print(r.status_code, r.text)
    return 0 if r.status_code == 200 else 1


if __name__ == "__main__":
    sys.exit(main())
