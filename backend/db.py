"""Baza de date FacePass (SQLAlchemy 2.0, SQLite implicit)."""
from __future__ import annotations

import enum
from datetime import datetime, timedelta, timezone

import logging
import shutil

from sqlalchemy import (JSON, Boolean, DateTime, Enum, Float, ForeignKey, Integer, LargeBinary, String,
                        create_engine, inspect, select, text)
from sqlalchemy.schema import CreateIndex, CreateTable
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

from backend.config import settings

engine = create_engine(settings.database_url, connect_args={"check_same_thread": False}
                       if settings.database_url.startswith("sqlite") else {})
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)

PASS_VALIDITY = timedelta(hours=24)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class FaceStatus(str, enum.Enum):
    NOT_ENROLLED = "NOT_ENROLLED"
    ENROLLED = "ENROLLED"


class PassStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    EXPIRED = "EXPIRED"
    REVOKED = "REVOKED"


class Participant(Base):
    __tablename__ = "participants"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    full_name: Mapped[str] = mapped_column(String(120), index=True)    # nu e unic: conturile Firebase pot avea același nume
    # Contul din Firebase (site): id-ul documentului participants/{uid}. NULL = participant doar local.
    firebase_uid: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    ticket_code: Mapped[str] = mapped_column(String(40), unique=True)
    ticket_valid: Mapped[bool] = mapped_column(Boolean, default=True)
    # Tag MIFARE Classic 1K opțional: UID-ul (hex) și textul NDEF scris pe el (ex. "Jianu Ioan")
    nfc_uid: Mapped[str | None] = mapped_column(String(32), unique=True, nullable=True)
    nfc_text: Mapped[str | None] = mapped_column(String(120), nullable=True)
    face_status: Mapped[FaceStatus] = mapped_column(Enum(FaceStatus), default=FaceStatus.NOT_ENROLLED)
    face_template: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)   # Fernet(float32[128])
    face_enrolled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    face_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_text_version: Mapped[str | None] = mapped_column(String(16), nullable=True)
    bracelet_status: Mapped[str] = mapped_column(String(16), default="NONE")   # NONE | ACTIVE | BLOCKED
    inside: Mapped[bool] = mapped_column(Boolean, default=False)              # anti-passback
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    passes: Mapped[list["DigitalPass"]] = relationship(back_populates="participant", cascade="all, delete-orphan")


class DigitalPass(Base):
    """Digital Pass din aplicația mobilă: token semnat, valabil 24 h (expires_at = created_at + 24h)."""
    __tablename__ = "digital_passes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    participant_id: Mapped[int] = mapped_column(ForeignKey("participants.id"), index=True)
    token_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    status: Mapped[PassStatus] = mapped_column(Enum(PassStatus), default=PassStatus.ACTIVE)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    participant: Mapped[Participant] = relationship(back_populates="passes")

    @property
    def effective_status(self) -> PassStatus:
        if self.status == PassStatus.ACTIVE and utcnow() >= _aware(self.expires_at):
            return PassStatus.EXPIRED
        return self.status


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    event: Mapped[str] = mapped_column(String(40), index=True)   # ENROLLED, ACCESS_GRANTED, FRAUD_FACE_MISMATCH...
    method: Mapped[str | None] = mapped_column(String(16), nullable=True)   # FACE | NFC | SYSTEM | API (VOICE = istoric, nu se mai folosește)
    claimed_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    participant_id: Mapped[int | None] = mapped_column(ForeignKey("participants.id"), nullable=True)
    similarity: Mapped[float | None] = mapped_column(Float, nullable=True)
    details: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class Outbox(Base):
    """Coada de scrieri către Firebase: poarta decide local, sincronizarea se face când există internet."""
    __tablename__ = "outbox"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    tries: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(String(300), nullable=True)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def init_db() -> None:
    _migrate_participants()
    Base.metadata.create_all(engine)


def _migrate_participants() -> None:
    """Schema veche (full_name unic, fără firebase_uid) -> schema nouă, păstrând toate rândurile.
    Înainte se face o copie a fișierului bazei de date."""
    insp = inspect(engine)
    if "participants" not in insp.get_table_names():
        return
    cols = {c["name"] for c in insp.get_columns("participants")}
    if "firebase_uid" in cols:
        return
    log = logging.getLogger("facepass.db")
    db_file = engine.url.database
    if db_file:
        backup = f"{db_file}.bak-{utcnow().strftime('%Y%m%d-%H%M%S')}"
        shutil.copy2(db_file, backup)
        log.info("Migrare schemă participants; copie de siguranță: %s", backup)
    keep = [c for c in cols if c in Participant.__table__.columns]
    indexes = [ix["name"] for ix in insp.get_indexes("participants")]   # citite ÎNAINTE de redenumire
    create_sql = str(CreateTable(Participant.__table__).compile(engine))
    index_sql = [str(CreateIndex(ix).compile(engine)) for ix in Participant.__table__.indexes]
    col_list = ", ".join(keep)
    # tranzacție explicită pe conexiunea sqlite3 brută: în SQLite și CREATE/ALTER se anulează la ROLLBACK
    raw = engine.raw_connection()
    try:
        dbapi = raw.driver_connection
        old_iso = dbapi.isolation_level
        dbapi.isolation_level = None
        cur = dbapi.cursor()
        cur.execute("PRAGMA legacy_alter_table=ON")      # FK-urile din audit_logs rămân pe „participants”
        cur.execute("BEGIN")
        try:
            cur.execute("ALTER TABLE participants RENAME TO participants_old")
            for name in indexes:
                cur.execute(f'DROP INDEX IF EXISTS "{name}"')
            cur.execute(create_sql)
            for sql in index_sql:
                cur.execute(sql)
            cur.execute(f"INSERT INTO participants ({col_list}, bracelet_status, inside) "
                        f"SELECT {col_list}, 'NONE', 0 FROM participants_old")
            cur.execute("DROP TABLE participants_old")
            cur.execute("COMMIT")
        except Exception:
            cur.execute("ROLLBACK")
            raise
        finally:
            dbapi.isolation_level = old_iso
    finally:
        raw.close()
    log.info("Migrare reușită: %d coloane păstrate", len(keep))


def find_participant(session, full_name: str) -> Participant | None:
    return session.scalar(select(Participant).where(Participant.full_name == full_name))


def audit(session, event: str, **kw) -> AuditLog:
    entry = AuditLog(event=event, **kw)
    session.add(entry)
    session.commit()
    return entry
