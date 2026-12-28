"""Provider calls only reach a local fake. Exercise real cookies, bearer tokens and SQL."""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import httpx
import jwt
from pydantic import SecretStr
import pytest
from sqlalchemy import delete, select, update

from app.core.config import settings
from app.db.session import engine
from app.main import app
from app.models.banking import BankAuthorization, BankConnection
from app.models.user import User

pytestmark = pytest.mark.integration
API = "/api/v2/banking"
BANK = {"name": "Banco de prueba", "country": "ES"}
PASSWORD = "correct-horse-battery-staple"
AUTH_URL = "https://auth.enablebanking.com/ais/start?sessionid=fake"
IBAN = "ES0000000000000000004321"


def register(client, mobile=False):
    data = {"displayName": "Test", "email": f"{uuid4()}@example.com", "password": PASSWORD}
    if mobile:
        data["deviceId"] = str(uuid4())
    path = "/api/v2/auth/mobile/register" if mobile else "/api/v1/auth/register"
    response = client.post(path, json=data)
    assert response.status_code == 201, response.text
    if mobile:
        client.headers["Authorization"] = "Bearer " + response.json()["accessToken"]
    return UUID(response.json()["user"]["id"])


@pytest.fixture()
def client():
    with engine.begin() as conn:
        conn.execute(delete(User))
    with TestClient(app) as c:
        yield c
    with engine.begin() as conn:
        conn.execute(delete(User))


@pytest.fixture()
def fake(tmp_path, monkeypatch):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    path = tmp_path / "test.pem"
    path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    ))
    app_id = uuid4()
    for name, value in {
        "mode": "sandbox", "application_id": app_id, "private_key_path": path,
        "encryption_key": SecretStr(Fernet.generate_key().decode()),
        "redirect_url": "http://localhost:8000/api/v2/banking/callback",
    }.items():
        monkeypatch.setattr(settings, "enable_banking_" + name, value)
    uid, session = str(uuid4()), str(uuid4())
    stub = {"calls": [], "url": AUTH_URL, "uid": uid, "session": session, "currency": "EUR"}

    def request(method, url, *, headers, follow_redirects, trust_env, timeout, **kwargs):
        assert not follow_redirects and not trust_env
        assert url.startswith("https://api.enablebanking.com/")
        token = headers["Authorization"].removeprefix("Bearer ")
        assert jwt.get_unverified_header(token)["kid"] == str(app_id)
        claims = jwt.decode(token, key.public_key(), algorithms=["RS256"],
                            audience="api.enablebanking.com", issuer="enablebanking.com")
        assert claims["exp"] - claims["iat"] == 300
        route = (method, url.removeprefix("https://api.enablebanking.com"))
        stub["calls"].append(route)
        if route == ("GET", "/application"):
            return httpx.Response(200, json={"active": True, "environment": stub.get("env", "SANDBOX"),
                                             "redirect_urls": [settings.enable_banking_redirect_url]})
        if route == ("GET", "/aspsps"):
            assert kwargs["params"] == {"country": "ES", "psu_type": "personal", "service": "AIS"}
            return httpx.Response(200, json={"aspsps": [
                {**BANK, "maximum_consent_validity": 3600, "psu_types": ["personal"]},
                {**BANK, "name": "Business only", "maximum_consent_validity": 3600, "psu_types": ["business"]},
            ]})
        if route == ("POST", "/auth"):
            data = kwargs["json"]
            assert data["aspsp"] == BANK and data["psu_type"] == "personal"
            assert data["access"]["balances"] is True and data["access"]["transactions"] is False
            until = datetime.fromisoformat(data["access"]["valid_until"])
            assert 0 < (until - datetime.now(timezone.utc)).total_seconds() <= 3600
            stub["state"] = data["state"]
            return httpx.Response(200, json={"url": stub["url"]})
        if route == ("POST", "/sessions"):
            assert kwargs["json"] == {"code": "one-time-code"}
            return httpx.Response(200, json={
                "session_id": session, "aspsp": stub.get("bank", BANK), "psu_type": "personal",
                "access": {"valid_until": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()},
                "accounts": [
                    {"account_id": {"iban": IBAN}, "currency": stub["currency"], "uid": uid},
                    {"currency": "EUR"}, {"currency": "USD", "uid": str(uuid4())},
                ],
            })
        if route == ("GET", f"/accounts/{uid}/balances"):
            if stub.get("fail"):
                return httpx.Response(403, json={"error": stub["fail"], "message": "secret provider detail"})
            return httpx.Response(200, json={"balances": [
                {"balance_type": "CLBD", "balance_amount": {"amount": "125.44", "currency": "EUR"}},
                {"balance_type": "ITAV", "balance_amount": {"amount": "1.99", "currency": "USD"}},
                {"balance_type": "ITAV", "balance_amount": {"amount": "-12.30", "currency": "EUR"}},
            ]})
        if route == ("DELETE", f"/sessions/{session}"):
            return httpx.Response(200, json={"message": "OK"})
        pytest.fail(f"Unexpected provider operation {route}")

    monkeypatch.setattr(httpx, "request", request)
    return stub


def begin(client, fake, channel="web"):
    response = client.post(f"{API}/authorizations", json={"country": "ES", "bank": BANK["name"], "channel": channel})
    assert response.json() == {"url": AUTH_URL}
    with engine.connect() as conn:
        assert fake["state"] != conn.scalar(select(BankAuthorization.state_digest))
    return {"state": fake["state"], "code": "one-time-code"}


def finish(params):
    # No app cookie or bearer token present in the external Android browser.
    with TestClient(app) as browser:
        result = browser.get(f"{API}/callback", params=params, follow_redirects=False)
        assert result.status_code == 303
        assert result.headers["cache-control"] == "no-store"
        assert result.headers["referrer-policy"] == "no-referrer"
        return result.headers["location"]


def test_disabled_and_unauthenticated(client):
    assert client.get(API).status_code == 401
    register(client)
    assert client.get(API).json() == {"mode": "disabled", "connections": []}
    assert client.get(f"{API}/banks").status_code == 403
    assert finish({"state": "forged"}).endswith("/failed")


@pytest.mark.parametrize("mobile", [False, True])
def test_owner_can_read_balances_privately_and_revoke(client, fake, monkeypatch, mobile):
    monkeypatch.setattr(settings, "enable_banking_owner_id", register(client, mobile))
    assert client.get(f"{API}/banks").json() == [BANK["name"]]
    params = begin(client, fake, "mobile" if mobile else "web")
    assert finish(params) == (f"{API}/return/linked" if mobile else "http://localhost:5173/money?banking=linked")
    assert finish(params).endswith("/failed")
    assert fake["calls"].count(("POST", "/sessions")) == 1
    response = client.get(API)
    row, = response.json()["connections"]
    account, = row["accounts"]
    assert account["lastFour"] == "4321" and account["balance"] is None
    target = f"{API}/connections/{row['id']}"
    url = f"{target}/accounts/{account['id']}/balance"
    assert client.post(f"{target}/accounts/{fake['uid']}/balance").status_code == 404
    with TestClient(app) as other:
        register(other)
        assert other.get(API).json() == {"mode": "disabled", "connections": []}
        assert other.post(url).status_code == other.delete(target).status_code == 403
        assert other.get("/api/v1/auth/privacy-export").json()["bankConnections"] == []
    updated = client.post(url)
    assert updated.status_code == 200, updated.text
    balance = updated.json()["accounts"][0]["balance"]
    assert balance["amount"] == "-12.30" and balance["kind"] == "ITAV"
    assert client.get("/api/v2/financial-accounts").json() == []
    exported = client.get("/api/v1/auth/privacy-export")
    assert exported.json()["bankConnections"] == [updated.json()]
    with engine.connect() as conn:
        encrypted = conn.scalar(select(BankConnection.encrypted_session))
    for secret in [IBAN, fake["session"], fake["uid"], "one-time-code", params["state"]]:
        assert secret not in exported.text + updated.text + response.text
        assert secret.encode() not in encrypted
    assert b"-12.30" not in encrypted
    fake["fail"] = "EXPIRED_SESSION"
    expired = client.post(url)
    assert expired.status_code == 409 and "secret provider detail" not in expired.text
    assert client.get(API).json()["connections"][0]["expired"] is True
    assert client.delete(target).status_code == 204
    assert fake["calls"][-1] == ("DELETE", "/sessions/" + fake["session"])
    assert client.get(API).json()["connections"] == []


def test_rejects_denied_expired_and_revoked_states(client, fake, monkeypatch):
    monkeypatch.setattr(settings, "enable_banking_owner_id", register(client))
    params = begin(client, fake)
    assert finish({**params, "error": "access_denied"}).endswith("failed")
    assert finish(params).endswith("failed")
    params = begin(client, fake)
    with engine.begin() as conn:
        conn.execute(update(BankAuthorization).values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)))
    assert finish(params).endswith("failed")
    params = begin(client, fake)
    with engine.begin() as conn:
        conn.execute(update(User).values(session_version=2))
    assert finish(params).endswith("failed")
    assert ("POST", "/sessions") not in fake["calls"]


def test_rejects_untrusted_redirect_and_wrong_environment(client, fake, monkeypatch):
    monkeypatch.setattr(settings, "enable_banking_owner_id", register(client))
    fake["url"] = "https://auth.enablebanking.com.example.invalid/"
    response = client.post(f"{API}/authorizations", json={"country": "ES", "bank": BANK["name"], "channel": "web"})
    assert response.status_code == 502 and fake["url"] not in response.text
    fake["env"] = "PRODUCTION"
    assert client.get(f"{API}/banks").status_code == 503


def test_no_usable_account_or_wrong_bank_revokes_session(client, fake, monkeypatch):
    monkeypatch.setattr(settings, "enable_banking_owner_id", register(client))
    fake["currency"] = "USD"
    assert finish(begin(client, fake)).endswith("no-eur")
    fake["bank"] = {**BANK, "name": "Other"}
    assert finish(begin(client, fake)).endswith("failed")
    assert fake["calls"].count(("DELETE", "/sessions/" + fake["session"])) == 2
    assert client.get(API).json()["connections"] == []


def test_user_deletion_clears_links_and_unfinished_authorizations(client, fake, monkeypatch):
    monkeypatch.setattr(settings, "enable_banking_owner_id", register(client))
    params = begin(client, fake)
    pending = begin(client, fake)
    assert finish(params).endswith("linked")
    response = client.request("DELETE", "/api/v1/auth/account", json={"password": PASSWORD, "confirmation": "DELETE"})
    assert response.status_code == 204
    assert ("DELETE", "/sessions/" + fake["session"]) in fake["calls"]
    assert finish(pending).endswith("failed")
    with engine.connect() as conn:
        assert not conn.scalar(select(BankConnection.id))
        assert not conn.scalar(select(BankAuthorization.state_digest))
