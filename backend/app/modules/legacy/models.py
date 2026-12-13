import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class LegacyIdMap(Base):
    """Correspondance ancien identifiant MySQL → nouvel identifiant.

    Rend la migration rejouable sans doublon."""

    __tablename__ = "legacy_id_map"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    source_table: Mapped[str] = mapped_column(String(40), primary_key=True)
    legacy_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    new_id: Mapped[uuid.UUID]
    migrated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
