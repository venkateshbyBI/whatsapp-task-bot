"""Client outlets, login accounts and the 131047 template resend (database/migrations/009).

Real Postgres with every migration; only Meta's Graph API and Supabase Auth are faked.
"""
from __future__ import annotations

from tests.conftest import ADMIN, ARUN, PRIYA, RAVI, post_webhook, requires_db, sql, status_payload
from tests.test_web import create, emp_id, h, seeds, web  # noqa: F401  (fixtures)

pytestmark = requires_db


# ------------------------------------------------------------------ client outlets
def test_outlets_crud_validation_and_permissions(web, seeds):
    body = {"client_id": seeds, "brand_name": "Seeds Lifestyle", "swiggy_id": "594997", "zomato_id": "20396756",
            "area": "Adyar", "city": "Chennai", "assigned_to": emp_id(RAVI)}
    r = web.post("/api/outlets", headers=h(ADMIN), json=body)
    assert r.status_code == 201, r.text
    o = r.json()
    assert o["created_by"]["name"] == "Admin" and o["assigned_to"]["name"] == "Ravi" and o["client_name"] == "Seeds Lifestyle"

    # same Swiggy ID on a second outlet is refused
    r = web.post("/api/outlets", headers=h(ADMIN), json={**body, "zomato_id": None, "area": "Alwarpet"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "duplicate_platform_id"
    # IDs must be digits
    r = web.post("/api/outlets", headers=h(ADMIN), json={**body, "swiggy_id": "12ab"})
    assert r.status_code == 422
    # only Admins change outlets; everyone can read them
    r = web.post("/api/outlets", headers=h(ARUN), json={**body, "swiggy_id": "793686"})
    assert r.status_code == 403
    assert len(web.get(f"/api/outlets?client_id={seeds}", headers=h(RAVI)).json()) == 1

    r = web.put(f"/api/outlets/{o['id']}", headers=h(ADMIN), json={**body, "area": "Adyar East"})
    assert r.status_code == 200 and r.json()["area"] == "Adyar East"

    c = next(x for x in web.get("/api/clients", headers=h(ADMIN)).json() if x["id"] == seeds)
    assert c["outlet_count"] == 1 and c["swiggy_count"] == 1 and c["cities"] == ["Chennai"]
    assert c["assigned_users"] == ["Ravi"]


def test_import_from_excel_rows(web):
    rows = [
        {"client_name": "Kampot", "brand_name": "Kampot", "swiggy_id": "718162", "zomato_id": "20671426",
         "area": "Bellandur", "city": "Bengaluru"},
        {"client_name": "Kampot", "brand_name": "Kampot", "swiggy_id": "1173548", "zomato_id": "22219543",
         "area": "Domlur", "city": "Bengaluru", "assigned_user": "Priya"},
        {"client_name": "Protein Box", "brand_name": "Protein Box", "swiggy_id": "", "zomato_id": "22843825",
         "area": "Panaji", "city": "Central Goa"},
        {"client_name": "", "brand_name": "Nothing"},
    ]
    r = web.post("/api/clients/import", headers=h(ADMIN), json={"rows": rows})
    assert r.status_code == 200, r.text
    res = r.json()
    assert (res["clients_created"], res["outlets_created"], res["outlets_updated"]) == (2, 3, 0)
    assert res["errors"] == [{"row": 4, "message": "Client name is empty"}]

    # importing the same sheet again updates instead of duplicating
    rows[0]["area"] = "Bellandur Main"
    res = web.post("/api/clients/import", headers=h(ADMIN), json={"rows": rows[:3]}).json()
    assert (res["clients_created"], res["outlets_created"], res["outlets_updated"]) == (0, 0, 3)
    outlets = web.get("/api/outlets", headers=h(ADMIN)).json()
    assert len(outlets) == 3
    assert {o["area"] for o in outlets} == {"Bellandur Main", "Domlur", "Panaji"}
    assert next(o for o in outlets if o["area"] == "Domlur")["assigned_to"]["name"] == "Priya"
    assert web.post("/api/clients/import", headers=h(RAVI), json={"rows": rows}).status_code == 403


# ------------------------------------------------------------------ login accounts
def test_credentials_are_admin_only_and_never_include_passwords(web, fake_auth):
    r = web.get("/api/employees/credentials", headers=h(ARUN))
    assert r.status_code == 403
    r = web.post(f"/api/employees/{emp_id(RAVI)}/temporary-password", headers=h(RAVI))
    assert r.status_code == 403

    r = web.post(f"/api/employees/{emp_id(RAVI)}/temporary-password", headers=h(ADMIN))
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    pw = r.json()["temporary_password"]
    assert len(pw) >= 12 and any(ch.isdigit() for ch in pw) and any(ch.isupper() for ch in pw)
    assert fake_auth.passwords["ravi@fc.test"] == pw

    rows = web.get("/api/employees/credentials", headers=h(ADMIN)).json()["rows"]
    ravi = next(x for x in rows if x["name"] == "Ravi")
    assert ravi["has_login"] and ravi["must_change_password"] and ravi["login_created_at"]
    assert ravi["role_label"] == "User" and ravi["email"] == "ravi@fc.test"
    assert ravi["last_password_reset_at"] and ravi["last_reset_email_at"] is None
    flat = str(rows).lower()
    assert "password\":" not in flat and pw.lower() not in flat and "hash" not in flat

    me = web.get("/api/me", headers=h(RAVI)).json()
    assert me["must_change_password"] is True
    assert web.post("/api/me/password-changed", headers=h(RAVI)).status_code == 200
    assert web.get("/api/me", headers=h(RAVI)).json()["must_change_password"] is False

    r = web.post(f"/api/employees/{emp_id(RAVI)}/reset-email", headers=h(ADMIN))
    assert r.status_code == 200 and fake_auth.reset_emails[-1][0] == "ravi@fc.test"
    rows = web.get("/api/employees/credentials", headers=h(ADMIN)).json()["rows"]
    assert next(x for x in rows if x["name"] == "Ravi")["last_reset_email_at"]
    r = web.post(f"/api/employees/{emp_id(PRIYA)}/reset-email", headers=h(ADMIN))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "no_login"


# ------------------------------------------------------------------ WhatsApp 131047
def test_131047_after_acceptance_resends_once_as_template(web, seeds, graph):
    sql("update employees set last_inbound_at = now() where whatsapp_number = %s", RAVI)   # window looks open
    create(web, ADMIN, RAVI, seeds)
    first = graph.to(RAVI)[-1]
    assert first["type"] == "text"

    post_webhook(web, status_payload(first["wa_id"], "failed", 131047))
    resent = graph.to(RAVI)[-1]
    assert resent["type"] == "template" and resent["template"]["name"] == "task_assignment_v2"
    n = web.get("/api/notifications?kind=assignment", headers=h(ADMIN)).json()["rows"][0]
    assert n["status"] == "sent" and n["channel"] == "template" and n["recipient_number"] == RAVI
    assert n["force_template"] is True

    # a second 131047 (or any other failure) does not loop
    count = len(graph.to(RAVI))
    post_webhook(web, status_payload(resent["wa_id"], "failed", 131047))
    assert len(graph.to(RAVI)) == count


def test_131047_respects_template_mode_never(make_client, graph):
    from tests.test_web import ALL, EMAILS
    client = make_client(test_allowed_recipients=ALL, template_mode="never")
    sql("update employees set email = %s where whatsapp_number = %s", EMAILS[ADMIN], ADMIN)
    sql("update employees set email = %s where whatsapp_number = %s", EMAILS[RAVI], RAVI)
    cid = client.post("/api/clients", headers=h(ADMIN), json={"name": "Toum"}).json()["id"]
    create(client, ADMIN, RAVI, cid)
    first = graph.to(RAVI)[-1]
    assert first["type"] == "text"
    post_webhook(client, status_payload(first["wa_id"], "failed", 131047))
    assert len(graph.to(RAVI)) == 1
    rows = client.get("/api/notifications", headers=h(ADMIN)).json()["rows"]
    n = next(r for r in rows if r["kind"] == "assignment")
    assert n["status"] == "failed" and "131047" in n["last_error"]


# ------------------------------------------------------------------ delivery check on the settings page
def test_settings_lists_employees_blocked_by_test_allowlist(make_client):
    from tests.test_web import EMAILS
    client = make_client(test_allowed_recipients=f"{ADMIN},{RAVI}")
    sql("update employees set email = %s where whatsapp_number = %s", EMAILS[ADMIN], ADMIN)
    d = client.get("/api/settings", headers=h(ADMIN)).json()["delivery"]
    assert d["test_mode"] is True and d["allowed_count"] == 2
    assert "Ravi" not in d["blocked_employees"] and "Priya" in d["blocked_employees"]
    assert client.get("/api/settings", headers=h(RAVI)).status_code == 403
