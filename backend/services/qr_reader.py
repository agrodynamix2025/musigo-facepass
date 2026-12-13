"""Coduri QR FacePass: generare (semnată) și citire continuă din camera 3D (Astra S, RGB).

Conținutul codului: ``FP:<cod bilet>.<semnătură>``. Semnătura e un HMAC scurt cu cheia secretă a plăcii,
ca un cod QR să nu poată fi inventat doar din codul biletului (care e previzibil). Fața se verifică
oricum după cod, exact ca la cardul NFC.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import threading
import time
from pathlib import Path

import cv2

from backend.config import settings

log = logging.getLogger("facepass.qr")

PREFIX = "FP:"
MODEL_DIR = Path(__file__).resolve().parents[2] / "models" / "wechat_qr"


def _secret() -> bytes:
    key = settings.fernet_key or ""
    if not key:
        raise RuntimeError("FERNET_KEY lipsește din ~/facepass/.env")
    return hashlib.sha256(b"facepass-qr|" + key.encode()).digest()


def _sig(code: str) -> str:
    mac = hmac.new(_secret(), code.encode(), hashlib.sha256).digest()
    return base64.b32encode(mac)[:8].decode()


def make_payload(ticket_code: str) -> str:
    return f"{PREFIX}{ticket_code}.{_sig(ticket_code)}"


def parse_payload(text: str) -> str | None:
    """Codul biletului dacă QR-ul e un cod FacePass valid (semnătură corectă), altfel None."""
    text = (text or "").strip()
    if not text.startswith(PREFIX) or "." not in text:
        return None
    code, _, sig = text[len(PREFIX):].rpartition(".")
    if not code or not hmac.compare_digest(sig.upper(), _sig(code)):
        return None
    return code


class QrScanner:
    """Fir care citește continuu (≈6 ori/s) ultimul cadru al camerei și reține ultimul cod FacePass văzut."""

    def __init__(self, cam, period: float = 0.15):
        self.cam, self.period = cam, period
        files = [MODEL_DIR / f for f in ("detect.prototxt", "detect.caffemodel", "sr.prototxt", "sr.caffemodel")]
        if all(f.exists() for f in files):
            self.det = cv2.wechat_qrcode_WeChatQRCode(*map(str, files))
            self.kind = "wechat-cnn"
        else:
            self.det = cv2.wechat_qrcode_WeChatQRCode()
            self.kind = "wechat"
        self._lock = threading.Lock()
        self._last: tuple[str, str, float] | None = None   # (cod bilet, text brut, momentul)
        self._handled: dict[str, float] = {}
        self.last_read: dict = {}                            # pentru site: ultimul cod citit
        self._run = False

    def start(self) -> "QrScanner":
        self._run = True
        threading.Thread(target=self._loop, name="qr-scan", daemon=True).start()
        log.info("Cititor QR pornit (%s)", self.kind)
        return self

    def stop(self):
        self._run = False

    def _loop(self):
        last_seq = 0
        while self._run:
            t0 = time.time()
            try:
                seq, frame = self.cam.peek()
                if frame is not None and seq != last_seq:
                    last_seq = seq
                    texts, _ = self.det.detectAndDecode(frame[0])
                    for t in texts:
                        code = parse_payload(t)
                        now = time.time()
                        with self._lock:
                            self.last_read = {"at": now, "valid": code is not None, "code": code,
                                              "text": t[:64]}
                            if code:
                                self._last = (code, t, now)
                        if not code and t:
                            log.info("QR citit, dar nu e un cod FacePass valid: %r", t[:40])
            except Exception as e:  # camera ocupată / cadru invalid: încercăm la următorul
                log.debug("qr: %s", e)
            time.sleep(max(0.0, self.period - (time.time() - t0)))

    def take(self, max_age: float = 1.5, repeat_after: float = 8.0) -> str | None:
        """Codul de bilet proaspăt citit, o singură dată (același cod se ignoră `repeat_after` secunde)."""
        with self._lock:
            if self._last is None:
                return None
            code, _, at = self._last
            now = time.time()
            if now - at > max_age or now - self._handled.get(code, 0) < repeat_after:
                return None
            self._handled[code] = now
            self._last = None
            return code
