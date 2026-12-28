"""Private AIS sessions. No provider identifiers are used as client-facing IDs."""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, Integer, LargeBinary, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class BankAuthorization(Base):
    __tablename__ = "bank_authorizations"

    state_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    session_version: Mapped[int] = mapped_column(Integer)
    application_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True))
    bank: Mapped[str] = mapped_column(String(160))
    country: Mapped[str] = mapped_column(String(2))
    channel: Mapped[str] = mapped_column(String(6))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class BankConnection(Base):
    __tablename__ = "bank_connections"
    __table_args__ = (
        UniqueConstraint("user_id", "application_id", "country", "bank", name="uq_bank_connection"),
    )

    id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[UUID] = mapped_column(PG_UUID(as_uuid=True))
    bank: Mapped[str] = mapped_column(String(160))
    country: Mapped[str] = mapped_column(String(2))
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    encrypted_session: Mapped[bytes] = mapped_column(LargeBinary)
