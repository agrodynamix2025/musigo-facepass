"""Criptarea șabloanelor faciale (embedding SFace float32[128]) cu Fernet (AES-128-CBC + HMAC)."""
from __future__ import annotations

import numpy as np
from cryptography.fernet import Fernet

from backend.config import settings

_fernet: Fernet | None = None


def fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        if not settings.fernet_key:
            raise RuntimeError("FERNET_KEY lipsește din ~/facepass/.env (vezi .env.example)")
        _fernet = Fernet(settings.fernet_key.encode())
    return _fernet


def encrypt_embedding(emb: np.ndarray) -> bytes:
    return fernet().encrypt(np.asarray(emb, dtype=np.float32).tobytes())


def decrypt_embedding(token: bytes) -> np.ndarray:
    return np.frombuffer(fernet().decrypt(token), dtype=np.float32).copy()
