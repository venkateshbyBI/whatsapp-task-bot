"""Login for the web app.

Supabase Auth issues the login token in the browser (email + password, forgot password).
The backend never trusts the browser: every /api request sends that token, the backend asks
Supabase who it belongs to, then maps the login to an active employee (employees.auth_user_id).
All permission checks happen in the backend and in Postgres.
"""
from __future__ import annotations

import hashlib
import logging
import time
from dataclasses import dataclass
from typing import Protocol

log = logging.getLogger("auth")


@dataclass(frozen=True)
class AuthUser:
    id: str
    email: str | None


class AuthError(Exception):
    """A login-admin action failed (message is safe to show to an admin)."""


class AuthProvider(Protocol):
    async def verify(self, token: str) -> AuthUser | None: ...
    async def create_login(self, email: str, password: str) -> str: ...
    async def set_password(self, auth_user_id: str, password: str) -> None: ...
    async def find_login(self, email: str) -> str | None: ...
    async def list_logins(self) -> dict[str, dict]: ...
    async def send_reset_email(self, email: str, redirect_to: str | None) -> None: ...


def _iso(v) -> str | None:
    if v is None:
        return None
    return v.isoformat() if hasattr(v, "isoformat") else str(v)


def login_info(u) -> dict:
    """Safe, display-only facts about a login. Never includes the password or its hash."""
    return {"auth_user_id": str(u.id), "email": u.email, "created_at": _iso(getattr(u, "created_at", None)),
            "last_sign_in_at": _iso(getattr(u, "last_sign_in_at", None)),
            "email_confirmed_at": _iso(getattr(u, "email_confirmed_at", None)),
            "banned_until": _iso(getattr(u, "banned_until", None))}


class SupabaseAuth:
    """Uses the server key, so it must only ever run in the backend."""

    def __init__(self, url: str, service_key: str, cache_seconds: int = 60):
        self._url, self._key, self._ttl = url, service_key, cache_seconds
        self._client = None
        self._cache: dict[str, tuple[float, AuthUser | None]] = {}

    async def _get(self):
        if self._client is None:
            from supabase import acreate_client
            self._client = await acreate_client(self._url, self._key)
        return self._client

    async def verify(self, token: str) -> AuthUser | None:
        key = hashlib.sha256(token.encode()).hexdigest()
        hit = self._cache.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        user = None
        try:
            client = await self._get()
            res = await client.auth.get_user(token)
            if res and res.user:
                # Only a confirmed email may be used to link the login to an employee record.
                confirmed = bool(getattr(res.user, "email_confirmed_at", None))
                user = AuthUser(id=str(res.user.id), email=res.user.email if confirmed else None)
        except Exception as exc:   # expired / invalid token
            log.info("Login token rejected: %s", type(exc).__name__)
        if len(self._cache) > 2000:
            self._cache.clear()
        self._cache[key] = (time.monotonic() + (self._ttl if user else 5), user)
        return user

    async def create_login(self, email: str, password: str) -> str:
        client = await self._get()
        try:
            res = await client.auth.admin.create_user(
                {"email": email, "password": password, "email_confirm": True})
            return str(res.user.id)
        except Exception as exc:
            existing = await self.find_login(email)
            if existing:
                await self.set_password(existing, password)
                return existing
            raise AuthError(f"Could not create the login: {exc}") from exc

    async def set_password(self, auth_user_id: str, password: str) -> None:
        client = await self._get()
        try:
            await client.auth.admin.update_user_by_id(auth_user_id, {"password": password})
        except Exception as exc:
            raise AuthError(f"Could not set the password: {exc}") from exc

    async def find_login(self, email: str) -> str | None:
        client = await self._get()
        page = 1
        while page <= 20:
            users = await client.auth.admin.list_users(page=page, per_page=200)
            if not users:
                return None
            for u in users:
                if (u.email or "").lower() == email.lower():
                    return str(u.id)
            if len(users) < 200:
                return None
            page += 1
        return None

    async def list_logins(self) -> dict[str, dict]:
        """auth user id -> login_info(). Admin screens only."""
        client = await self._get()
        out: dict[str, dict] = {}
        for page in range(1, 21):
            users = await client.auth.admin.list_users(page=page, per_page=200)
            for u in users or []:
                out[str(u.id)] = login_info(u)
            if not users or len(users) < 200:
                break
        return out

    async def send_reset_email(self, email: str, redirect_to: str | None) -> None:
        client = await self._get()
        try:
            opts = {"redirect_to": redirect_to} if redirect_to else {}
            await client.auth.reset_password_for_email(email, opts)
        except Exception as exc:
            raise AuthError(f"Could not send the reset email: {exc}") from exc
