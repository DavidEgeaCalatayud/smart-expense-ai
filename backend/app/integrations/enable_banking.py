"""Small AIS-only adapter. No caller-supplied hosts, redirects or credentials."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import logging
import re
from time import time
from urllib.parse import urlsplit
from uuid import UUID

from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
import httpx
import jwt
from pydantic import AwareDatetime, BaseModel, ValidationError

from app.banking_schemas import Balance
from app.core.api_errors import ApiError
from app.core.config import settings


API = "https://api.enablebanking.com"
EXPIRED = {"CLOSED_SESSION", "EXPIRED_SESSION", "SESSION_DOES_NOT_EXIST"}


# HTTPX's INFO records otherwise contain account and session IDs in URL paths.
logging.getLogger("httpx").addFilter(lambda record: API not in record.getMessage())


class Bank(BaseModel):
    name: str
    country: str
    maximum_consent_validity: int
    psu_types: list[str]


class BankList(BaseModel):
    aspsps: list[Bank]


class AccountId(BaseModel):
    iban: str | None = None


class Account(BaseModel):
    uid: UUID | None = None
    currency: str
    account_id: AccountId | None = None

    @property
    def last_four(self) -> str | None:
        iban = self.account_id.iban if self.account_id else None
        if iban:
            compact = iban.replace(" ", "").upper()
            if re.fullmatch(r"[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}", compact):
                return compact[-4:]
        return None


class Access(BaseModel):
    valid_until: AwareDatetime


class SessionData(BaseModel):
    session_id: UUID
    accounts: list[Account]
    aspsp: dict[str, str]
    psu_type: str
    access: Access


def provider_error() -> ApiError:
    return ApiError(502, "bank_provider", "No se pudo completar la consulta bancaria. Inténtalo más tarde.")


def session_expired() -> ApiError:
    return ApiError(409, "bank_expired", "Autorización caducada. Desconecta el banco y vuelve a vincularlo.")


def _token() -> str:
    try:
        path = settings.enable_banking_private_key_path
        if path is None:
            raise ValueError
        key = load_pem_private_key(path.read_bytes(), password=None)
        if not isinstance(key, RSAPrivateKey) or key.key_size < 2048:
            raise ValueError
        now = int(time())
        return jwt.encode(
            {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + 300},
            key, algorithm="RS256", headers={"kid": str(settings.enable_banking_application_id)},
        )
    except (OSError, ValueError, TypeError, UnsupportedAlgorithm, jwt.PyJWTError):
        raise ApiError(503, "bank_key", "Revisa la clave de firma de Enable Banking en el servidor.") from None


def _request(method: str, path: str, **kwargs) -> dict:
    try:
        response = httpx.request(
            method, API + path, headers={"Authorization": f"Bearer {_token()}", "Accept": "application/json"},
            timeout=httpx.Timeout(12, connect=4), follow_redirects=False, trust_env=False, **kwargs,
        )
        if response.status_code == 429:
            raise ApiError(429, "bank_limit", "Se ha alcanzado el límite de consultas del banco. Espera para repetir.")
        if method == "DELETE" and response.status_code == 204:
            return {}
        data = response.json()
    except (httpx.HTTPError, ValueError):
        raise provider_error() from None
    if not isinstance(data, dict):
        raise provider_error()
    if not response.is_success:
        error = data.get("error")
        if isinstance(error, str) and error in EXPIRED:
            if method == "DELETE":
                return {}
            raise session_expired()
        if error == "ASPSP_RATE_LIMIT_EXCEEDED":
            raise ApiError(429, "bank_limit", "Tu banco ha limitado temporalmente las consultas.")
        raise provider_error()
    return data


def banks(country: str) -> dict[str, Bank]:
    application = _request("GET", "/application")
    if (application.get("environment") != settings.enable_banking_mode.upper()
            or application.get("active") is not True
            or settings.enable_banking_redirect_url not in (application.get("redirect_urls") or [])):
        raise ApiError(503, "bank_configuration", "Comprueba el entorno, la activación y la URL de retorno en Enable Banking.")
    data = _request("GET", "/aspsps", params={"country": country, "service": "AIS", "psu_type": "personal"})
    try:
        items = BankList.model_validate(data).aspsps
    except ValidationError:
        raise provider_error() from None
    return {
        item.name: item for item in items
        if item.country == country and "personal" in item.psu_types
        and 0 < len(item.name) <= 160 and item.maximum_consent_validity > 0
    }


def start(bank: Bank, state: str) -> str:
    duration = min(bank.maximum_consent_validity, 90 * 86400)
    until = datetime.now(timezone.utc) + timedelta(seconds=duration)
    data = _request("POST", "/auth", json={
        "access": {"valid_until": until.isoformat(), "balances": True, "transactions": False,
                   "transactions_extended_history": False},
        "aspsp": {"name": bank.name, "country": bank.country},
        "state": state, "redirect_url": settings.enable_banking_redirect_url,
        "psu_type": "personal", "language": "es",
    })
    url = data.get("url")
    if not isinstance(url, str) or not url.startswith("https://auth.enablebanking.com/"):
        raise provider_error()
    if urlsplit(url).netloc != "auth.enablebanking.com" or any(c.isspace() for c in url):
        raise provider_error()
    return url


def exchange(code: str) -> SessionData:
    data = _request("POST", "/sessions", json={"code": code})
    try:
        return SessionData.model_validate(data)
    except ValidationError:
        raise provider_error() from None


def balance(uid: UUID) -> Balance:
    data = _request("GET", f"/accounts/{uid}/balances")
    entries = data.get("balances")
    if not isinstance(entries, list):
        raise provider_error()
    # Available first, then booked. Never add different representations of the same money.
    for kind in ("ITAV", "CLAV", "ITBD", "CLBD"):
        for entry in entries:
            if not isinstance(entry, dict) or entry.get("balance_type") != kind:
                continue
            money = entry.get("balance_amount")
            if not isinstance(money, dict) or money.get("currency") != "EUR":
                continue
            raw = money.get("amount")
            if not isinstance(raw, str) or not re.fullmatch(r"-?[0-9]{1,10}(?:\.[0-9]{1,2}0*)?", raw):
                raise provider_error()
            return Balance(amount=format(Decimal(raw), ".2f"), kind=kind, fetchedAt=datetime.now(timezone.utc))
    raise ApiError(422, "bank_no_balance", "El banco no ha facilitado un saldo disponible o contable en euros.")


def revoke(session_id: UUID) -> None:
    _request("DELETE", f"/sessions/{session_id}")
