"""Control hardware pe MCU-ul VENTUNO Q, prin aplicația App Lab `facepass-hw`:
LED verde / LED roșu / servomotor (barieră) / display TFT ST7789V 240x320.

Linux (acest proces) --HTTP--> app facepass-hw (container, port 7000) --Router Bridge--> sketch MCU.
Dacă aplicația nu rulează, comenzile sunt doar logate (modul simulare), ca poarta să poată fi
testată și fără hardware.

Stări (comportamentul e implementat în sketch):
  STATE_IDLE      ecran albastru „FACEPASS GATE”, barieră 0°
  STATE_SCANNING  ecran cu numele + „Priveste in camera...”, LED verde clipește, barieră 0°
  STATE_SUCCESS   ecran VERDE „ACCES PERMIS”, LED verde, barieră 90° 5 s apoi coboară lin
  STATE_FRAUD     ecran ROȘU „ACCES REFUZAT” + motiv, LED roșu intermitent, barieră 0° imediat
  STATE_ERROR     ecran ROȘU „ACCES REFUZAT” + motiv, LED roșu fix, barieră 0° imediat
"""
from __future__ import annotations

import logging

import httpx

from backend.config import settings

log = logging.getLogger("facepass.hw")

STATE_IDLE, STATE_SCANNING, STATE_SUCCESS, STATE_FRAUD, STATE_ERROR = (
    "STATE_IDLE", "STATE_SCANNING", "STATE_SUCCESS", "STATE_FRAUD", "STATE_ERROR")


class HardwareIO:
    def __init__(self, hw_api_url: str | None = None):
        self.url = (hw_api_url or settings.hw_api_url).rstrip("/")
        self.online = self.health()
        if not self.online:
            log.warning("Aplicația App Lab facepass-hw nu răspunde la %s — LED/servo/display în modul simulare", self.url)

    def health(self) -> bool:
        try:
            d = httpx.get(f"{self.url}/api/health", timeout=2.0).json()
            if d.get("mcu"):
                log.info("MCU: %s", d["mcu"])        # ex. rc522=0x92 servo=0 tft=1
            return d.get("ok", False)
        except Exception:
            return False

    def set_state(self, state: str, text: str = "") -> bool:
        """text = numele participantului (SCANNING/SUCCESS) sau motivul refuzului (FRAUD/ERROR),
        afișat pe display-ul ST7789 (diacriticele se elimină în app, fontul nu le are)."""
        name = state.replace("STATE_", "").lower()
        try:
            ok = httpx.get(f"{self.url}/api/state/{name}", params={"text": text},
                           timeout=2.0).json().get("ok", False)
            self.online = True
            log.info("💡 %s %s", state, f"«{text}»" if text else "")
            return ok
        except Exception as e:
            if self.online:
                log.warning("MCU indisponibil (%s): %s", state, e)
            else:
                log.info("💡 [simulat] %s %s", state, f"«{text}»" if text else "")
            self.online = False
            return False
