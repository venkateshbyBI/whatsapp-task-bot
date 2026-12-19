"""Database access. Every call goes through a Postgres function (sql/003_functions.sql).

`Repository` only knows function names and parameters; the transport is pluggable:
- SupabaseRpc  : production/test deployments (Supabase API, service key)
- tests use a psycopg transport that calls the same SQL functions directly.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from typing import Any, Protocol

from app.timeutil import iso, now_utc

log = logging.getLogger("db")


class RpcTransport(Protocol):
    async def call(self, fn: str, params: dict[str, Any]) -> Any: ...


class SupabaseRpc:
    """Calls Postgres functions through the Supabase REST API (PostgREST)."""

    def __init__(self, url: str, key: str):
        self._url, self._key = url, key
        self._client = None

    async def _get(self):
        if self._client is None:
            from supabase import acreate_client
            self._client = await acreate_client(self._url, self._key)
        return self._client

    async def call(self, fn: str, params: dict[str, Any]) -> Any:
        client = await self._get()
        res = await client.rpc(fn, params).execute()
        return res.data


def _clean(params: dict[str, Any]) -> dict[str, Any]:
    out = {}
    for k, v in params.items():
        if isinstance(v, datetime):
            v = iso(v)
        elif isinstance(v, (dict, list)) and k in ("p_raw", "p_metadata"):
            v = json.loads(json.dumps(v, default=str))
        out[k] = v
    return out


class Repository:
    def __init__(self, transport: RpcTransport):
        self.t = transport

    async def _call(self, fn: str, **params: Any) -> Any:
        return await self.t.call(fn, _clean(params))

    # ---------------------------------------------------------------- directory
    async def get_directory(self) -> list[dict]:
        return await self._call("get_directory") or []

    # ---------------------------------------------------------------- inbound
    async def record_inbound(self, *, wa_message_id: str, from_number: str, to_number: str | None,
                             msg_type: str, body: str | None, raw: dict, received_at: datetime) -> dict:
        return await self._call("record_inbound_message", p_wa_message_id=wa_message_id, p_from=from_number,
                                p_to=to_number, p_type=msg_type, p_body=body, p_raw=raw,
                                p_received_at=received_at)

    async def mark_processed(self, message_id: str, status: str, error: str | None = None,
                             task_id: str | None = None) -> None:
        await self._call("mark_message_processed", p_id=message_id, p_status=status,
                         p_error=(error or None) and error[:2000], p_task_id=task_id)

    async def claim_stuck_messages(self, *, min_age_seconds: int, limit: int) -> list[dict]:
        """Inbound messages saved but never processed (e.g. the app restarted mid-processing)."""
        return await self._call("claim_stuck_messages", p_min_age_seconds=min_age_seconds,
                                p_limit=limit) or []

    # ---------------------------------------------------------------- group access control
    async def get_group_config(self, group_id: str) -> dict | None:
        return await self._call("get_group_config", p_group_id=group_id)

    # ---------------------------------------------------------------- tasks
    async def create_task(self, *, assigned_by: str, assigned_to: str, task_text: str,
                          source_message_id: str | None, channel: str = "direct",
                          group_id: str | None = None) -> dict:
        return await self._call("create_task", p_assigned_by=assigned_by, p_assigned_to=assigned_to,
                                p_task_text=task_text, p_source_message_id=source_message_id,
                                p_channel=channel, p_group_id=group_id)

    async def get_open_tasks(self, employee_id: str) -> list[dict]:
        return await self._call("get_open_tasks", p_employee_id=employee_id) or []

    async def get_task_by_ref(self, ref: str) -> dict | None:
        return await self._call("get_task_by_ref", p_ref=ref)

    async def complete_task(self, task_id: str, actor_id: str, message_id: str | None) -> dict:
        return await self._call("complete_task", p_task_id=task_id, p_actor_id=actor_id,
                                p_message_id=message_id)

    # ---------------------------------------------------------------- notifications
    async def claim_due(self, *, thresholds: dict[str, int], limit: int, lease_seconds: int,
                        max_attempts: int = 5, now: datetime | None = None) -> list[dict]:
        return await self._call("claim_due_notifications", p_now=now or now_utc(), p_limit=limit,
                                p_lease_seconds=lease_seconds, p_max_attempts=max_attempts,
                                **thresholds) or []

    async def claim_notification(self, notification_id: str, lease_seconds: int) -> dict | None:
        return await self._call("claim_notification", p_notification_id=notification_id,
                                p_now=now_utc(), p_lease_seconds=lease_seconds)

    async def still_valid(self, notification_id: str) -> bool:
        return bool(await self._call("notification_still_valid", p_notification_id=notification_id))

    async def record_send_result(self, notification_id: str, *, success: bool, wa_message_id: str | None,
                                 channel: str | None, error: str | None, retryable: bool,
                                 max_attempts: int, backoff_seconds: int, body: str | None) -> dict:
        return await self._call("record_send_result", p_notification_id=notification_id, p_success=success,
                                p_wa_message_id=wa_message_id, p_channel=channel, p_error=error,
                                p_retryable=retryable, p_max_attempts=max_attempts,
                                p_backoff_seconds=backoff_seconds, p_body=body, p_now=now_utc())

    async def apply_status(self, wa_message_id: str, status: str, timestamp: datetime,
                           error: str | None) -> dict:
        return await self._call("apply_status_update", p_wa_message_id=wa_message_id, p_status=status,
                                p_timestamp=timestamp, p_error=error)

    # ---------------------------------------------------------------- logs / admin
    async def log_activity(self, task_id: str | None, action: str, actor_id: str | None = None,
                           metadata: dict | None = None) -> None:
        try:
            await self._call("log_activity", p_task_id=task_id, p_action=action, p_actor_id=actor_id,
                             p_metadata=metadata or {})
        except Exception:  # logging must never break the main flow
            log.exception("log_activity failed (%s)", action)

    async def simulate_age(self, ref: str, minutes: int) -> dict:
        return await self._call("simulate_task_age", p_ref=ref, p_minutes=minutes)

    async def pending_overview(self) -> list[dict]:
        return await self._call("get_pending_overview") or []
