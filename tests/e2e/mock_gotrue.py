"""A tiny in-memory stand-in for Supabase Auth (GoTrue) for local end-to-end runs. NOT for production."""
from __future__ import annotations

import base64
import json
import secrets
from datetime import datetime, timezone
import time
import uuid

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
                   expose_headers=["*"])
USERS: dict[str, dict] = {}          # id -> user (with _password)
TOKENS: dict[str, str] = {}          # access token -> user id
REFRESH: dict[str, str] = {}
RECOVERIES: list[str] = []


def _b64(d: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()


def _public(u: dict) -> dict:
    return {k: v for k, v in u.items() if not k.startswith("_")}


def _new_user(email: str, password: str) -> dict:
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    u = {"id": str(uuid.uuid4()), "aud": "authenticated", "role": "authenticated", "email": email.lower(),
         "email_confirmed_at": now, "phone": "", "app_metadata": {"provider": "email", "providers": ["email"]},
         "user_metadata": {}, "identities": [], "created_at": now, "updated_at": now, "_password": password}
    USERS[u["id"]] = u
    return u


def _session(u: dict) -> dict:
    exp = int(time.time()) + 3600
    token = f"{_b64({'alg': 'HS256', 'typ': 'JWT'})}.{_b64({'sub': u['id'], 'email': u['email'], 'exp': exp, 'aud': 'authenticated', 'role': 'authenticated', 'session_id': secrets.token_hex(8)})}.{secrets.token_urlsafe(16)}"
    refresh = secrets.token_urlsafe(24)
    TOKENS[token] = u["id"]
    REFRESH[refresh] = u["id"]
    return {"access_token": token, "token_type": "bearer", "expires_in": 3600, "expires_at": exp,
            "refresh_token": refresh, "user": _public(u)}


def _by_token(auth: str | None) -> dict:
    token = (auth or "").removeprefix("Bearer ").strip()
    uid = TOKENS.get(token)
    if not uid:
        raise HTTPException(401, detail={"code": 401, "msg": "invalid JWT"})
    return USERS[uid]


def _err(status: int, code: str, msg: str):
    return JSONResponse({"code": status, "error_code": code, "msg": msg, "error": code,
                         "error_description": msg}, status_code=status)


@app.post("/auth/v1/token")
async def token(request: Request, grant_type: str):
    body = await request.json()
    if grant_type == "password":
        u = next((x for x in USERS.values() if x["email"] == str(body.get("email", "")).lower()), None)
        if not u or u["_password"] != body.get("password"):
            return _err(400, "invalid_credentials", "Invalid login credentials")
        u["last_sign_in_at"] = datetime.now(timezone.utc).isoformat()     # as Supabase records it
        return _session(u)
    if grant_type == "refresh_token":
        uid = REFRESH.pop(body.get("refresh_token", ""), None)
        if not uid:
            return _err(400, "refresh_token_not_found", "Invalid Refresh Token")
        return _session(USERS[uid])
    return _err(400, "unsupported_grant_type", "unsupported")


@app.get("/auth/v1/user")
async def get_user(authorization: str | None = Header(None)):
    return _public(_by_token(authorization))


@app.put("/auth/v1/user")
async def update_user(request: Request, authorization: str | None = Header(None)):
    u = _by_token(authorization)
    body = await request.json()
    if "password" in body:
        u["_password"] = body["password"]
    return _public(u)


@app.post("/auth/v1/logout")
async def logout(authorization: str | None = Header(None)):
    TOKENS.pop((authorization or "").removeprefix("Bearer ").strip(), None)
    return Response(status_code=204)


@app.post("/auth/v1/recover")
async def recover(request: Request):
    RECOVERIES.append((await request.json()).get("email", ""))
    return {}


@app.post("/auth/v1/admin/users")
async def admin_create(request: Request):
    body = await request.json()
    if any(x["email"] == body["email"].lower() for x in USERS.values()):
        return _err(422, "email_exists", "A user with this email address has already been registered")
    return _public(_new_user(body["email"], body.get("password", secrets.token_hex(8))))


@app.put("/auth/v1/admin/users/{uid}")
async def admin_update(uid: str, request: Request):
    body = await request.json()
    u = USERS.get(uid)
    if not u:
        return _err(404, "user_not_found", "User not found")
    if "password" in body:
        u["_password"] = body["password"]
    return _public(u)


@app.get("/auth/v1/admin/users")
async def admin_list(page: int = 1, per_page: int = 50):
    users = list(USERS.values())[(page - 1) * per_page: page * per_page]
    return {"users": [_public(u) for u in users], "aud": "authenticated"}


@app.get("/debug/recoveries")
async def recoveries():
    return RECOVERIES
