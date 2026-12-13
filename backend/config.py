"""Configurare FacePass din variabile de mediu / ~/facepass/.env (fără dependențe externe)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv(ROOT / ".env")


def _f(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


@dataclass(frozen=True)
class Settings:
    fernet_key: str = field(default_factory=lambda: os.environ.get("FERNET_KEY", ""))
    openni2_redist: str = field(default_factory=lambda: os.environ.get(
        "OPENNI2_REDIST", str(ROOT / "openni2_redist_arm64")))
    database_url: str = field(default_factory=lambda: os.environ.get(
        "DATABASE_URL", f"sqlite:///{ROOT / 'facepass.db'}"))
    face_threshold: float = field(default_factory=lambda: _f("FACE_THRESHOLD", 0.60))
    face_margin: float = field(default_factory=lambda: _f("FACE_MARGIN", 0.10))
    hw_api_url: str = field(default_factory=lambda: os.environ.get("HW_API_URL", "http://127.0.0.1:7000"))
    approach_distance_mm: int = field(default_factory=lambda: int(_f("APPROACH_DISTANCE_MM", 1200)))
    # Firebase (site): cheia service account e un fișier în afara codului; fără ea poarta rulează doar local
    firebase_credentials: str = field(default_factory=lambda: os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", ""))
    gate_name: str = field(default_factory=lambda: os.environ.get("GATE_NAME", "Poarta A"))
    # UID-ul real al cardului (hex) se trimite în Firebase doar după publicarea regulilor care îl acceptă
    firebase_push_nfc: bool = field(default_factory=lambda: os.environ.get("FIREBASE_PUSH_NFC", "0") == "1")
    anti_passback: bool = field(default_factory=lambda: os.environ.get("ANTI_PASSBACK", "1") == "1")
    # 1 = acordul facial e considerat dat pentru toți: prima intrare cu cardul înregistrează fața (cu informare
    # vocală înainte de captură), apoi intrarea se face doar cu fața. 0 = acordul vine din aplicație.
    # prag pentru recunoașterea 1:N (poartă fără card, chioșc, plată); 1:1 cu card rămâne face_threshold
    face_id_threshold: float = field(default_factory=lambda: _f("FACE_ID_THRESHOLD", 0.42))
    # 1:1 cu cardul/QR-ul (știm cine pretinde că e): pragul recomandat OpenCV pentru SFace e 0.363
    face_verify_threshold: float = field(default_factory=lambda: _f("FACE_VERIFY_THRESHOLD", 0.36))
    # sub acest scor e clar altă persoană → alarmă; între el și pragul de verificare se reîncearcă, fără alarmă
    face_fraud_threshold: float = field(default_factory=lambda: _f("FACE_FRAUD_THRESHOLD", 0.22))
    # șablonul se adaptează doar la recunoașteri sigure
    face_adapt_threshold: float = field(default_factory=lambda: _f("FACE_ADAPT_THRESHOLD", 0.42))
    face_consent_default: bool = field(default_factory=lambda: os.environ.get("FACE_CONSENT_DEFAULT", "0") == "1")


settings = Settings()
