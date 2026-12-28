from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class AuthorizationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    country: str = Field(pattern=r"^[A-Z]{2}$")
    bank: str = Field(min_length=1, max_length=160)
    channel: Literal["web", "mobile"]


class AuthorizationResponse(BaseModel):
    url: str


class Balance(BaseModel):
    amount: str
    currency: Literal["EUR"] = "EUR"
    kind: Literal["ITAV", "CLAV", "ITBD", "CLBD"]
    fetchedAt: datetime


class BankAccountView(BaseModel):
    id: UUID
    lastFour: str | None
    balance: Balance | None = None


class ConnectionView(BaseModel):
    id: UUID
    bank: str
    country: str
    validUntil: datetime
    expired: bool
    accounts: list[BankAccountView]


class BankingView(BaseModel):
    mode: Literal["disabled", "sandbox", "production"]
    connections: list[ConnectionView]
