from uuid import uuid4

from cryptography.fernet import Fernet
import httpx
import pytest
from pydantic import ValidationError

from app.core.api_errors import ApiError
from app.core.config import Settings
from app.integrations import enable_banking as provider


def test_sandbox_configuration_is_explicit_and_production_requires_https():
    values = dict(
        enable_banking_mode="sandbox", enable_banking_owner_id=uuid4(), enable_banking_application_id=uuid4(),
        enable_banking_encryption_key=Fernet.generate_key().decode(), enable_banking_private_key_path="test.pem",
        enable_banking_redirect_url="http://localhost:8000/api/v2/banking/callback",
    )
    assert Settings(_env_file=None, **values).enable_banking_mode == "sandbox"
    for overrides in [
        {"enable_banking_owner_id": None}, {"enable_banking_mode": "production"},
        {"enable_banking_encryption_key": "invalid"}, {"app_debug": True},
        {"enable_banking_redirect_url": "http://insecure.example/api/v2/banking/callback"},
        {"enable_banking_redirect_url": "https://example.test/unexpected"},
        {"enable_banking_redirect_url": "https://example.test/api/v2/banking/callback?redirect=unsafe"},
        {"enable_banking_mode": "production", "app_env": "production", "auth_cookie_secure": True},
    ]:
        with pytest.raises(ValidationError):
            Settings(_env_file=None, **(values | overrides))


@pytest.mark.parametrize("raw", ["1.234", 2.5, "NaN", "1e2", "Infinity", "", "2,05"])
def test_balance_requires_exact_decimal_strings(monkeypatch, raw):
    data = {"balances": [{"balance_type": "ITAV", "balance_amount": {"amount": raw, "currency": "EUR"}}]}
    monkeypatch.setattr(provider, "_request", lambda *args: data)
    with pytest.raises(ApiError, match="consulta bancaria"):
        provider.balance(uuid4())


def test_booked_fallback_and_no_fabricated_zero(monkeypatch):
    entries = [
        {"balance_type": "OPAV", "balance_amount": {"amount": "5.00", "currency": "EUR"}},
        {"balance_type": "ITAV", "balance_amount": {"amount": "6.00", "currency": "USD"}},
        {"balance_type": "ITBD", "balance_amount": {"amount": "0.010", "currency": "EUR"}},
    ]
    monkeypatch.setattr(provider, "_request", lambda *args: {"balances": entries})
    assert provider.balance(uuid4()).amount == "0.01"
    entries.pop()
    with pytest.raises(ApiError) as error:
        provider.balance(uuid4())
    assert error.value.code == "bank_no_balance"


def test_timeout_and_rate_limits_are_sanitized(monkeypatch):
    monkeypatch.setattr(provider, "_token", lambda: "fake")

    def timeout(*args, **kwargs):
        raise httpx.ReadTimeout("sensitive provider context")

    monkeypatch.setattr(httpx, "request", timeout)
    with pytest.raises(ApiError) as error:
        provider.balance(uuid4())
    assert error.value.status_code == 502 and "sensitive" not in str(error.value)
    monkeypatch.setattr(httpx, "request", lambda *a, **k: httpx.Response(429, text="sensitive"))
    with pytest.raises(ApiError) as error:
        provider.balance(uuid4())
    assert error.value.status_code == 429 and "sensitive" not in str(error.value)
