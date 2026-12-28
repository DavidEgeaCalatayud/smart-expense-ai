"""One-time AIS authorizations and encrypted, owner-scoped bank sessions."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision = "0018_personal_banking"
down_revision = "0017_fin_account_state_history"
branch_labels = None
depends_on = None


def _owner_columns():
    return (
        sa.Column("user_id", UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("application_id", UUID(), nullable=False),
        sa.Column("bank", sa.String(160), nullable=False),
        sa.Column("country", sa.String(2), nullable=False),
    )


def upgrade() -> None:
    op.create_table(
        "bank_authorizations",
        sa.Column("state_digest", sa.String(64), primary_key=True),
        *_owner_columns(),
        sa.Column("session_version", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(6), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False, index=True),
    )
    op.create_table(
        "bank_connections",
        sa.Column("id", UUID(), primary_key=True),
        *_owner_columns(),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("encrypted_session", sa.LargeBinary(), nullable=False),
        sa.UniqueConstraint("user_id", "application_id", "country", "bank", name="uq_bank_connection"),
    )


def downgrade() -> None:
    op.drop_table("bank_connections")
    op.drop_table("bank_authorizations")
