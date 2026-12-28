"""One owner per installation. Bank balances are independent of manual net worth."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import secrets
from uuid import UUID, uuid4

from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.banking_schemas import AuthorizationRequest, Balance, BankAccountView, ConnectionView
from app.core.api_errors import ApiError
from app.core.config import settings
from app.integrations import enable_banking as provider
from app.models.banking import BankAuthorization, BankConnection
from app.models.user import User


class _Account(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    uid: UUID
    last_four: str | None
    balance: Balance | None = None


class _Session(BaseModel):
    owner: UUID
    application: UUID
    connection: UUID
    session_id: UUID
    accounts: list[_Account]


def enabled_for(user_id: UUID) -> bool:
    return settings.enable_banking_mode != "disabled" and settings.enable_banking_owner_id == user_id


def _cipher() -> Fernet:
    key = settings.enable_banking_encryption_key
    if not key:
        raise ApiError(503, "bank_key", "Falta la clave de cifrado bancaria.")
    return Fernet(key.get_secret_value())


def _seal(data: _Session) -> bytes:
    return _cipher().encrypt(data.model_dump_json().encode())


def _open(row: BankConnection) -> _Session:
    try:
        data = _Session.model_validate_json(_cipher().decrypt(row.encrypted_session))
        if (row.user_id, row.application_id, row.id) != (data.owner, data.application, data.connection):
            raise InvalidToken
        return data
    except (InvalidToken, ValidationError):
        raise ApiError(503, "bank_key", "No se pudo descifrar la conexión. Revisa la clave del servidor.") from None


def _view(row: BankConnection) -> ConnectionView:
    session = _open(row)
    return ConnectionView(
        id=row.id, bank=row.bank, country=row.country, validUntil=row.valid_until,
        expired=row.valid_until <= datetime.now(timezone.utc),
        accounts=[
            BankAccountView(id=a.id, lastFour=a.last_four, balance=a.balance)
            for a in session.accounts
        ],
    )


def _owned(user_id: UUID):
    return select(BankConnection).where(
        BankConnection.user_id == user_id,
        BankConnection.application_id == settings.enable_banking_application_id,
    )


def connections(db: Session, user_id: UUID) -> list[ConnectionView]:
    rows = db.scalars(_owned(user_id).order_by(BankConnection.bank, BankConnection.country))
    return [_view(row) for row in rows]


def begin(db: Session, user: User, payload: AuthorizationRequest) -> str:
    existing = db.scalar(_owned(user.id).where(
        BankConnection.country == payload.country, BankConnection.bank == payload.bank,
    ))
    if existing:
        raise ApiError(409, "bank_linked", "El banco ya está vinculado. Desconéctalo antes de volver a autorizar.")
    bank = provider.banks(payload.country).get(payload.bank)
    if bank is None:
        raise ApiError(422, "bank_unknown", "Elige un banco de la lista actual.")
    state = secrets.token_urlsafe(32)
    url = provider.start(bank, state)
    now = datetime.now(timezone.utc)
    db.execute(delete(BankAuthorization).where(BankAuthorization.expires_at <= now))
    db.add(BankAuthorization(
        state_digest=sha256(state.encode()).hexdigest(), user_id=user.id,
        application_id=settings.enable_banking_application_id, session_version=user.session_version,
        country=bank.country, bank=bank.name, channel=payload.channel, expires_at=now + timedelta(minutes=10),
    ))
    db.commit()
    return url


def consume(db: Session, state: str) -> BankAuthorization | None:
    if settings.enable_banking_mode == "disabled" or len(state) != 43:
        return None
    authorization = db.scalar(
        delete(BankAuthorization).where(
            BankAuthorization.state_digest == sha256(state.encode()).hexdigest(),
            BankAuthorization.user_id == settings.enable_banking_owner_id,
            BankAuthorization.application_id == settings.enable_banking_application_id,
            BankAuthorization.expires_at > datetime.now(timezone.utc),
        ).returning(BankAuthorization)
    )
    if authorization:
        db.expunge(authorization)
    # Consume the nonce before any external call, including on denial or network failure.
    db.commit()
    if authorization:
        user = db.get(User, authorization.user_id)
        if user and user.is_active and user.session_version == authorization.session_version:
            return authorization
    return None


def _try_revoke(session_id: UUID) -> None:
    try:
        provider.revoke(session_id)
    except ApiError:
        # Cleanup must not prevent deleting a user or mask a failed authorization.
        pass


def complete(db: Session, attempt: BankAuthorization, code: str) -> None:
    session = provider.exchange(code)
    try:
        if (session.psu_type != "personal" or session.aspsp.get("country") != attempt.country
                or session.aspsp.get("name") != attempt.bank
                or session.access.valid_until <= datetime.now(timezone.utc)):
            raise provider.provider_error()
        accounts = {
            a.uid: _Account(uid=a.uid, last_four=a.last_four)
            for a in session.accounts if a.uid is not None and a.currency == "EUR"
        }
        if not accounts:
            raise ApiError(422, "bank_no_eur", "No se han autorizado cuentas en euros con acceso a saldos.")
        connection_id = uuid4()
        data = _Session(
            owner=attempt.user_id, application=attempt.application_id, connection=connection_id,
            session_id=session.session_id, accounts=list(accounts.values()),
        )
        db.add(BankConnection(
            id=connection_id, user_id=attempt.user_id, application_id=attempt.application_id,
            bank=attempt.bank, country=attempt.country, valid_until=session.access.valid_until,
            encrypted_session=_seal(data),
        ))
        db.commit()
    except (IntegrityError, ApiError) as exc:
        db.rollback()
        _try_revoke(session.session_id)
        if isinstance(exc, IntegrityError):
            raise ApiError(409, "bank_linked", "No se pudo guardar la conexión.") from None
        raise


def _connection(db: Session, owner: UUID, connection_id: UUID) -> BankConnection:
    row = db.scalar(_owned(owner).where(BankConnection.id == connection_id).with_for_update())
    if not row:
        raise ApiError(404, "bank_missing", "Conexión no encontrada.")
    return row


def refresh(db: Session, owner: UUID, connection_id: UUID, account_id: UUID) -> ConnectionView:
    row = _connection(db, owner, connection_id)
    if row.valid_until <= datetime.now(timezone.utc):
        raise provider.session_expired()
    session = _open(row)
    account = next((a for a in session.accounts if a.id == account_id), None)
    if account is None:
        raise ApiError(404, "bank_missing", "Cuenta no encontrada.")
    try:
        account.balance = provider.balance(account.uid)
    except ApiError as exc:
        if exc.code == "bank_expired":
            row.valid_until = datetime.now(timezone.utc)
            db.commit()
        raise
    row.encrypted_session = _seal(session)
    db.commit()
    return _view(row)


def disconnect(db: Session, owner: UUID, connection_id: UUID) -> None:
    row = _connection(db, owner, connection_id)
    provider.revoke(_open(row).session_id)
    db.execute(delete(BankAuthorization).where(
        BankAuthorization.user_id == owner, BankAuthorization.application_id == row.application_id,
        BankAuthorization.bank == row.bank, BankAuthorization.country == row.country,
    ))
    db.delete(row)
    db.commit()


def revoke_before_user_deletion(db: Session, owner: UUID) -> None:
    if enabled_for(owner):
        for row in db.scalars(_owned(owner)):
            try:
                _try_revoke(_open(row).session_id)
            except ApiError:
                # The FK cascade still removes inaccessible ciphertext when deleting a user.
                continue
