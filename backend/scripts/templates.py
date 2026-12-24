"""Export or submit the WhatsApp message templates defined in app/messages.py.

  python -m scripts.templates export            # writes backend/whatsapp_templates/whatsapp_templates.json
  python -m scripts.templates submit --dry-run  # shows what would be sent to Meta
  python -m scripts.templates submit            # creates templates in your WABA (uses .env.<APP_ENV>)
  python -m scripts.templates status            # lists templates and their approval status
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

import httpx

from app.messages import TEMPLATES

OUT = pathlib.Path(__file__).resolve().parents[1] / "whatsapp_templates" / "whatsapp_templates.json"


def definitions() -> list[dict]:
    return [{
        "name": t.name,
        "language": t.language,
        "category": t.category,
        "components": [{"type": "BODY", "text": t.body, "example": {"body_text": [list(t.example)]}}],
    } for t in TEMPLATES.values()]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["export", "submit", "status"])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    if args.action == "export":
        OUT.write_text(json.dumps(definitions(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote {OUT}")
        return 0

    from app.config import get_settings
    s = get_settings()
    if not s.whatsapp_business_account_id:
        print("Set WHATSAPP_BUSINESS_ACCOUNT_ID first.")
        return 1
    url = f"https://graph.facebook.com/{s.graph_api_version}/{s.whatsapp_business_account_id}/message_templates"
    headers = {"Authorization": f"Bearer {s.whatsapp_access_token.get_secret_value()}"}

    if args.action == "status":
        r = httpx.get(url, headers=headers, params={"fields": "name,status,category,language", "limit": 100})
        for t in r.json().get("data", []):
            print(f"{t['name']:<28} {t['language']:<6} {t['category']:<10} {t['status']}")
        return 0 if r.status_code < 400 else 1

    for d in definitions():
        if args.dry_run:
            print(json.dumps(d, indent=2, ensure_ascii=False))
            continue
        r = httpx.post(url, headers=headers, json=d)
        print(d["name"], r.status_code, r.text[:300])
    return 0


if __name__ == "__main__":
    sys.exit(main())
