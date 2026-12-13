# FacePass - puntea hardware: MCU (LED-uri, servo-barieră, display ST7789, RC522) <-> REST :7000
# Backend-ul FacePass (pe Linux, în afara containerului) apelează:
#   GET /api/state/<idle|scanning|success|fraud|error>?text=...  -> Bridge.call("set_state", STARE, text)
#        text = numele participantului (SCANNING / SUCCESS) sau motivul refuzului (FRAUD / ERROR)
#   GET /api/nfc/last                                            -> ultimul card citit de RC522 (seq crescător)
#   GET /api/health                                              -> stare + diagnostic MCU (rc522, servo, tft)
import threading
import time
import unicodedata

from arduino.app_utils import App, Bridge, Logger
from arduino.app_bricks.web_ui import WebUI

logger = Logger("facepass-hw")
ui = WebUI()
_lock = threading.Lock()
last_card = {"seq": 0, "uid": None, "data": "", "status": None, "ts": None}
current_state = {"name": "IDLE", "text": ""}


def ascii_text(s: str, max_len: int = 40) -> str:
    """Fontul display-ului nu are diacritice: „Ștefan Țăranu” -> „Stefan Taranu”."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return "".join(c if 32 <= ord(c) < 127 else "?" for c in s)[:max_len]


def on_nfc_card(uid, data, status):
    with _lock:
        last_card.update(seq=last_card["seq"] + 1, uid=uid, data=data, status=status, ts=time.time())
        seq = last_card["seq"]
    logger.info(f"NFC #{seq}: uid={uid} status={status} bytes={len(data) // 2}")
    ui.send_message("nfc_card", dict(last_card))


Bridge.provide("nfc_card", on_nfc_card)


def set_state(name: str, text: str = ""):
    text = ascii_text(text)
    try:
        ok = bool(Bridge.call("set_state", name.upper(), text))
        if ok:
            current_state.update(name=name.upper(), text=text)
        return {"ok": ok, **current_state}
    except Exception as e:
        logger.error(f"set_state({name}, {text!r}) a esuat: {e}")
        return {"ok": False, "error": str(e)}


def make_state_handler(name):
    def handler(text: str = ""):
        return set_state(name, text)
    return handler


for _name in ("idle", "scanning", "success", "fraud", "error"):
    ui.expose_api("GET", f"/api/state/{_name}", make_state_handler(_name))


def nfc_last():
    with _lock:
        return dict(last_card)


ui.expose_api("GET", "/api/nfc/last", nfc_last)


def health():
    try:
        mcu = str(Bridge.call("hw_status"))      # ex. "rc522=0x92 servo=0 tft=1"
    except Exception as e:
        mcu = f"MCU indisponibil: {e}"
    # "state" = ultima comandă de la Linux; starea reală (MCU revine singur la IDLE) e în "mcu"
    return {"ok": True, "last_cmd": current_state["name"], "nfc_seq": last_card["seq"], "mcu": mcu}


ui.expose_api("GET", "/api/health", health)

App.run()
