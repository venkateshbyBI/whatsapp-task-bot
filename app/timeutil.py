"""Time helpers: everything is UTC internally, IST only for display."""
from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def from_unix(value: str | int | None) -> datetime:
    try:
        return datetime.fromtimestamp(int(value), tz=timezone.utc)
    except (TypeError, ValueError):
        return now_utc()


def to_local_str(dt: datetime | str | None, tz: str = "Asia/Kolkata") -> str:
    if isinstance(dt, str):
        dt = parse_ts(dt)
    if dt is None:
        return "-"
    return dt.astimezone(ZoneInfo(tz)).strftime("%d %b %Y, %I:%M %p IST")
