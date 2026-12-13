"""Cititor NFC: RFID-RC522 (MIFARE Classic 1K, NDEF Text) prin MCU + simulare.

Fluxul real: sketch-ul de pe MCU (app App Lab `facepass-hw`) citește UID-ul și sectoarele 1..4 ale
cardului și le trimite prin Bridge; aplicația le expune la GET {HW_API_URL}/api/nfc/last.
Aici decodăm TLV-ul NDEF și extragem textul (ex. "Jianu Ioan").

RC522 citește doar MIFARE Classic (și UID-ul altor carduri ISO 14443-A); NU poate citi telefoane
(HCE / ISO 14443-4). Telefoanele nu pot fi folosite ca „card”: pentru ele există Digital Pass-ul din aplicație.

Simulare (fără card): `NfcReader.simulate("Jianu Ioan")` — folosită din terminal (gate_interactive.py
tastând `nfc Jianu Ioan`) sau din API-ul backend-ului.
"""
from __future__ import annotations

import logging
import queue
import threading
import time
from dataclasses import dataclass

import httpx

from backend.config import settings

log = logging.getLogger("facepass.nfc")


@dataclass
class NfcRead:
    uid: str | None
    text: str | None
    source: str          # "rc522" | "simulated"
    status: str = "OK"   # OK | PARTIAL | AUTH_FAIL | UNSUPPORTED_TYPE | NO_NDEF


# ---------------------------------------------------------------- NDEF
def parse_ndef_text(data: bytes) -> list[str]:
    """Extrage toate înregistrările NDEF Text (RTD 'T') din zona de date MIFARE Classic (TLV)."""
    texts: list[str] = []
    i = 0
    while i < len(data):
        t = data[i]
        if t == 0x00:                      # NULL TLV
            i += 1
            continue
        if t == 0xFE:                      # Terminator TLV
            break
        if i + 1 >= len(data):
            break
        length = data[i + 1]
        hdr = 2
        if length == 0xFF:                 # lungime pe 3 octeți
            length = int.from_bytes(data[i + 2:i + 4], "big")
            hdr = 4
        value = data[i + hdr:i + hdr + length]
        if t == 0x03:                      # NDEF Message TLV
            texts.extend(_parse_ndef_message(value))
        i += hdr + length                  # 0x01 Lock / 0x02 Memory control / altele: sărite
    return texts


def _parse_ndef_message(msg: bytes) -> list[str]:
    out, i = [], 0
    while i < len(msg):
        h = msg[i]
        sr, il, tnf = bool(h & 0x10), bool(h & 0x08), h & 0x07
        type_len = msg[i + 1]
        j = i + 2
        if sr:
            payload_len = msg[j]
            j += 1
        else:
            payload_len = int.from_bytes(msg[j:j + 4], "big")
            j += 4
        id_len = 0
        if il:
            id_len = msg[j]
            j += 1
        rtype = msg[j:j + type_len]
        j += type_len + id_len
        payload = msg[j:j + payload_len]
        if tnf == 0x01 and rtype == b"T" and payload:       # Well-known, Text
            status = payload[0]
            lang_len = status & 0x3F
            enc = "utf-16" if status & 0x80 else "utf-8"
            out.append(payload[1 + lang_len:].decode(enc, errors="replace").strip())
        i = j + payload_len
        if h & 0x40:                                        # ME (message end)
            break
    return out


def build_ndef_text_tlv(text: str, lang: str = "ro") -> bytes:
    """Construiește TLV-ul NDEF Text (pentru teste / scriere)."""
    payload = bytes([len(lang)]) + lang.encode() + text.encode("utf-8")
    record = bytes([0xD1, 0x01, len(payload)]) + b"T" + payload       # MB|ME|SR, TNF=1
    return bytes([0x03, len(record)]) + record + b"\xFE"


# ---------------------------------------------------------------- cititoare
class NfcReader:
    """Agregă cititorul real (RC522 prin MCU) și simularea; `wait_for_card()` întoarce primul card."""

    def __init__(self, hw_api_url: str | None = None, poll_s: float = 0.1):
        self.url = (hw_api_url or settings.hw_api_url).rstrip("/")
        self.poll_s = poll_s
        self._sim: queue.Queue[NfcRead] = queue.Queue()
        self._last_seq: int | None = None
        self.hw_ok = False

    def simulate(self, text: str, uid: str | None = None) -> None:
        self._sim.put(NfcRead(uid=uid or "SIM-" + text.upper().replace(" ", "")[:12], text=text, source="simulated"))

    def _poll_hw(self) -> NfcRead | None:
        try:
            r = httpx.get(f"{self.url}/api/nfc/last", timeout=1.0)
            r.raise_for_status()
            d = r.json()
            self.hw_ok = True
        except Exception:
            self.hw_ok = False
            return None
        seq = int(d.get("seq") or 0)
        if self._last_seq is None:          # la pornire: ignoră cardul citit înainte
            self._last_seq = seq
            return None
        if seq == self._last_seq:
            return None
        self._last_seq = seq
        raw = bytes.fromhex(d.get("data") or "")
        texts = parse_ndef_text(raw)
        status = d.get("status") or "OK"
        if status == "OK" and not texts:
            status = "NO_NDEF"
        return NfcRead(uid=d.get("uid"), text=texts[0] if texts else None, source="rc522", status=status)

    def flush(self) -> None:
        """Uită cardurile citite de RC522 înainte (ex. la începutul unei noi interacțiuni).
        Cardurile simulate rămân în coadă: sunt cerute explicit de operator."""
        self._last_seq = None
        self._poll_hw()

    def poll(self) -> NfcRead | None:
        """Citire fără așteptare (cititorul e interogat continuu de MCU la 150 ms)."""
        try:
            card = self._sim.get_nowait()
        except queue.Empty:
            card = self._poll_hw()
        if card:
            log.info("NFC %s uid=%s text=%r status=%s", card.source, card.uid, card.text, card.status)
        return card

    def wait_for_card(self, timeout: float, stop_event: threading.Event | None = None) -> NfcRead | None:
        end = time.time() + timeout
        while time.time() < end:
            if stop_event is not None and stop_event.is_set():
                return None
            try:
                return self._sim.get_nowait()
            except queue.Empty:
                pass
            card = self._poll_hw()
            if card:
                log.info("NFC %s uid=%s text=%r status=%s", card.source, card.uid, card.text, card.status)
                return card
            time.sleep(self.poll_s)
        return None
