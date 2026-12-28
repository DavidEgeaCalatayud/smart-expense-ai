from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import PlainTextResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.banking_schemas import AuthorizationRequest, AuthorizationResponse, BankingView, ConnectionView
from app.core.api_errors import ApiError
from app.core.config import settings
from app.db.session import get_db
from app.integrations import enable_banking
from app.models.user import User
from app.services import banking_service as banking
from app.services.auth_rate_limit import consume_limit


router = APIRouter(prefix="/banking", tags=["personal-banking"])


def owner(user: User = Depends(get_current_user)) -> User:
    if not banking.enabled_for(user.id):
        raise ApiError(403, "bank_disabled", "Conexión bancaria no habilitada para esta cuenta.")
    return user


def limit(db: Session, user: User, operation: str, maximum: int) -> None:
    if not consume_limit(db, "bank-" + operation, str(user.id), maximum, 60):
        raise ApiError(429, "bank_limit", "Espera un minuto antes de repetir la operación.")


@router.get("")
def status(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> BankingView:
    if not banking.enabled_for(user.id):
        return BankingView(mode="disabled", connections=[])
    return BankingView(mode=settings.enable_banking_mode, connections=banking.connections(db, user.id))


@router.get("/banks")
def banks(
    country: str = Query("ES", pattern="^[A-Z]{2}$"),
    user: User = Depends(owner), db: Session = Depends(get_db),
) -> list[str]:
    limit(db, user, "catalogue", 15)
    return sorted(enable_banking.banks(country), key=str.casefold)


@router.post("/authorizations")
def authorize(
    payload: AuthorizationRequest, user: User = Depends(owner), db: Session = Depends(get_db),
) -> AuthorizationResponse:
    limit(db, user, "authorize", 5)
    return AuthorizationResponse(url=banking.begin(db, user, payload))


@router.get("/callback", include_in_schema=False)
def callback(request: Request, db: Session = Depends(get_db)) -> RedirectResponse:
    # Browser callbacks must work even when the owner signed in on Android.
    params = request.query_params
    states = params.getlist("state")
    attempt = banking.consume(db, states[0]) if len(states) == 1 else None
    outcome = "failed"
    codes = params.getlist("code")
    if attempt and "error" not in params and len(codes) == 1 and 0 < len(codes[0]) <= 4096:
        try:
            banking.complete(db, attempt, codes[0])
            outcome = "linked"
        except ApiError as exc:
            if exc.code == "bank_no_eur":
                outcome = "no-eur"
    # Never forward a provider code, state, session ID or error description.
    if attempt and attempt.channel == "web":
        return RedirectResponse(f"{settings.frontend_origin}/money?banking={outcome}", status_code=303)
    return RedirectResponse(f"/api/v2/banking/return/{outcome}", status_code=303)


@router.get("/return/{outcome}", include_in_schema=False, response_class=PlainTextResponse)
def result(outcome: Literal["linked", "no-eur", "failed"]) -> str:
    message = {
        "linked": "Banco vinculado. Ya puedes consultar tus saldos.",
        "no-eur": "El banco no ha proporcionado cuentas en euros con acceso a saldos.",
        "failed": "La autorización no se ha completado. Puedes volver a intentarlo.",
    }[outcome]
    return f"Smart Expense AI\n\n{message}\n\nVuelve a Mi dinero y pulsa Recargar bancos."


@router.post("/connections/{connection_id}/accounts/{account_id}/balance")
def refresh(
    connection_id: UUID, account_id: UUID, user: User = Depends(owner), db: Session = Depends(get_db),
) -> ConnectionView:
    limit(db, user, "balance", 15)
    return banking.refresh(db, user.id, connection_id, account_id)


@router.delete("/connections/{connection_id}", status_code=204)
def disconnect(
    connection_id: UUID, user: User = Depends(owner), db: Session = Depends(get_db),
) -> None:
    limit(db, user, "disconnect", 10)
    banking.disconnect(db, user.id, connection_id)
