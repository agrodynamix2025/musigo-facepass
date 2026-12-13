"""Serviciul facial al porții pentru site (chioșc, plată, oglinda live a porții), pe portul 8000.

Rulează în procesul porții (un singur proces deține camera). Contract (PROMPT_CAMERA_AI.md, Faza 2):
  GET  /health                      {camera, depth, model, enrolled, gate:{state,text}, busy}
  POST /identify {station_id, purpose}   {status, uid?, name?, similarity?, margin?, ms}
       status ∈ MATCH | UNCERTAIN | NO_MATCH | NO_FACE | SPOOF | TOO_CLOSE | CAMERA_ERROR | BUSY
  GET  /gate/events?after=<id>       {events:[{id, ts, state, text}], state:{state,text}}   (oglinda porții)
  GET  /gate/log                     {log:[decizii ale porții], inside:[cine e înăuntru]}     (cameră + NFC)
  POST /gate/exit {participant_id}   marchează ieșirea (și șterge fața persoanei de pe poartă)
  POST /hold {seconds}               chioșcul/plata rezervă camera: poarta nu pornește sesiuni (0 = eliberează)
Nu returnează niciodată imagini sau vectori. Cheie opțională: header X-Station-Key = FACE_STATION_KEY.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from backend.config import settings
from backend.db import FaceStatus, Participant, SessionLocal, audit
from backend.services.face_capture import capture
from backend.services.face_engine import SFaceRecognizer, YuNetDetector
from backend.services.qr_reader import make_payload
from backend.services.ecosystem import EcoError, EcoStore, PURPOSE_ZONE

log = logging.getLogger("facepass.face_service")


class FaceService:
    def __init__(self, gate, port: int = 8000, host: str = "0.0.0.0"):
        self.gate, self.port, self.host = gate, port, host
        self.key = os.environ.get("FACE_STATION_KEY", "")
        origins = os.environ.get("FACE_CORS_ORIGINS", "")
        self.origins = {o.strip().rstrip("/") for o in origins.split(",") if o.strip()}
        self.det = YuNetDetector()            # instanțe proprii: modelele OpenCV nu sunt sigure între fire
        self.rec = SFaceRecognizer()
        self.events: deque[dict] = deque(maxlen=50)
        self._seq = 0
        self._ev_lock = threading.Lock()
        self.gate_state = {"state": "IDLE", "text": ""}
        self.decisions: deque[dict] = deque(maxlen=60)
        self._dec_seq = 0
        self.card_ok: set[str] = set()       # au confirmat cardul la chioșc (o singură dată, până la ieșire/repornire)
        self.httpd = None
        try:   # ecosistem (aplicație + site nou): instanțe proprii de modele pentru selfie-uri
            self.eco = EcoStore(gate, YuNetDetector(), SFaceRecognizer())
        except Exception:
            log.exception("Ecosistemul nu a putut porni")
            self.eco = None

    # ------------------------------------------------------------ evenimentele porții (oglinda live)
    def gate_event(self, state: str, text: str = ""):
        state = state.removeprefix("STATE_")          # hwio: „STATE_SUCCESS” → „SUCCESS”
        with self._ev_lock:
            self._seq += 1
            self.gate_state = {"state": state, "text": text}
            self.events.append({"id": self._seq, "ts": time.time(), "state": state, "text": text})

    def events_after(self, after: int) -> dict:
        with self._ev_lock:
            return {"events": [e for e in self.events if e["id"] > after], "state": dict(self.gate_state),
                    "last": self._seq}

    # ------------------------------------------------------------ jurnalul porții (cameră + NFC)
    GRANTED = {"ACCESS_GRANTED": "Acces permis", "ENROLLED": "Acces permis · față înregistrată", "EXIT": "Ieșire"}
    REFUSED = {
        "ALREADY_INSIDE": "Deja în interior", "TICKET_INVALID": "Bilet invalid", "BRACELET_BLOCKED": "Card furat/blocat · alarmă", "CARD_MISMATCH": "Cardul nu corespunde feței",
        "NOT_FOUND": "Card necunoscut", "UNKNOWN_FACE_NO_CARD": "Față necunoscută, cardul n-a fost apropiat",
        "IDENTIFY_FAILED": "Fața nu a putut fi verificată", "VERIFY_INCONCLUSIVE": "Verificare neconcludentă",
        "ENROLL_FAILED": "Înregistrarea feței a eșuat", "FRAUD_SPOOF": "Poză sau ecran detectat",
        "FRAUD_SPOOF_ENROLL": "Poză sau ecran detectat", "FRAUD_FACE_MISMATCH": "Fața nu corespunde cardului",
    }

    def record(self, event: str, name: str | None, method: str | None, similarity=None, participant_id=None):
        """Apelat de poartă pentru fiecare decizie (vezi audit() din gate_interactive)."""
        if event not in self.GRANTED and event not in self.REFUSED:
            return
        m = (method or "").upper()
        how = "Card + față" if event == "ENROLLED" or (m.startswith("NFC") and similarity is not None) \
            else "Față" if m.startswith("FACE") else "Card" if m.startswith("NFC") else "Manual"
        with self._ev_lock:
            self._dec_seq += 1
            self.decisions.appendleft({
                "id": self._dec_seq, "ts": time.time(), "event": event, "granted": event in self.GRANTED,
                "exit": event == "EXIT", "name": name or "Persoană neidentificată", "method": how,
                "reason": self.GRANTED.get(event) or self.REFUSED.get(event),
                "similarity": round(similarity, 3) if similarity is not None else None,
                "participant_id": participant_id})
        if self.eco is not None:
            try:
                self.eco.on_gate_decision(event, participant_id, event in self.GRANTED)
            except Exception:
                log.exception("eco: decizie poartă")

    @staticmethod
    def uid_of(p: Participant) -> str:
        return p.firebase_uid or f"local-{p.id}"

    def gate_log(self) -> dict:
        with SessionLocal() as s:
            uids = {p.id: self.uid_of(p) for p in s.query(Participant).all()}
            inside = [{"participant_id": p.id, "name": p.full_name, "uid": self.uid_of(p)}
                      for p in s.query(Participant).filter(Participant.inside.is_(True)).order_by(Participant.full_name)]
        with self._ev_lock:
            log_ = [{**d, "uid": uids.get(d["participant_id"])} for d in self.decisions]
        return {"log": log_, "inside": inside}

    def check_card(self, uid: str, seconds: float = 15) -> dict:
        """Al doilea factor la chioșc: după față, persoana apropie cardul; trebuie să fie cardul ei."""
        with SessionLocal() as s:
            p = (s.get(Participant, int(uid[6:])) if uid.startswith("local-") and uid[6:].isdigit()
                 else s.query(Participant).filter(Participant.firebase_uid == uid).first())
            if p is None:
                return {"status": "NOT_FOUND"}
            expected, name, blocked = p.nfc_uid, p.full_name, p.bracelet_status == "BLOCKED"
        self.gate.hold_until = max(self.gate.hold_until, time.time() + seconds + 10)
        if not self.gate.cam_owner.acquire(timeout=20):
            return {"status": "BUSY"}
        try:
            self.gate.nfc.flush()
            card = self.gate.nfc.wait_for_card(timeout=min(max(seconds, 3), 30))
        finally:
            self.gate.cam_owner.release()
        if card is None:
            return {"status": "NO_CARD"}
        if expected is None:
            return {"status": "NO_CARD_LINKED", "card": card.uid}
        if card.uid != expected:
            log.warning("Chioșc: %s a apropiat alt card (%s, așteptat %s)", name, card.uid, expected)
            return {"status": "MISMATCH", "card": card.uid}
        self.card_ok.add(uid)
        return {"status": "BLOCKED" if blocked else "OK", "card": card.uid}

    def qr_create(self, name: str) -> dict:
        """Cod QR FacePass pentru un nume: același participant dacă numele există deja, altfel unul nou."""
        name = " ".join(name.split())[:120]
        if len(name) < 2:
            return {"ok": False, "error": "Scrie un nume."}
        import secrets
        with SessionLocal() as s:
            p = next((x for x in s.query(Participant).all() if x.full_name.casefold() == name.casefold()), None)
            existing = p is not None
            if p is None:
                while True:
                    code = "FP-QR-" + secrets.token_hex(3).upper()
                    if not s.query(Participant).filter(Participant.ticket_code == code).first():
                        break
                p = Participant(full_name=name, ticket_code=code, ticket_valid=True)
                s.add(p)
                s.commit()
                audit(s, "QR_TICKET_CREATED", method="QR", claimed_name=name, participant_id=p.id)
                log.info("Bilet QR nou: %s (%s)", name, code)
            return {"ok": True, "name": p.full_name, "ticket_code": p.ticket_code, "payload": make_payload(p.ticket_code),
                    "existing": existing, "has_face": p.face_status == FaceStatus.ENROLLED and p.face_template is not None,
                    "uid": self.uid_of(p)}

    def qr_last(self) -> dict:
        qr = getattr(self.gate, "qr", None)
        if qr is None:
            return {"enabled": False}
        r = dict(qr.last_read)
        if r.get("code"):
            with SessionLocal() as s:
                p = s.query(Participant).filter(Participant.ticket_code == r["code"]).first()
                r["name"] = p.full_name if p else None
        if r.get("at"):
            r["age_s"] = round(time.time() - r.pop("at"), 1)
        return {"enabled": True, **r}

    def identify_qr(self, purpose: str, station_id: str, seconds: float = 20.0) -> dict:
        """Chioșc/plată cu cod QR: așteaptă un cod citit de camera 3D DUPĂ apăsarea butonului."""
        qr = getattr(self.gate, "qr", None)
        if qr is None:
            return {"status": "CAMERA_ERROR"}
        t0 = time.time()
        deadline = t0 + max(3.0, min(float(seconds), 30.0))
        while time.time() < deadline:
            r = dict(qr.last_read)
            if r.get("at", 0) > t0:
                if not r.get("valid"):
                    return {"status": "INVALID_QR", "ms": int((time.time() - t0) * 1000)}
                with SessionLocal() as s:
                    p = s.query(Participant).filter(Participant.ticket_code == r["code"]).first()
                    if p is None:
                        return {"status": "NO_MATCH", "ms": int((time.time() - t0) * 1000)}
                    if self.eco is not None:
                        self.eco.seen(p.id, PURPOSE_ZONE.get(purpose, "chiosc"), purpose)
                    audit(s, "QR_IDENTIFY_MATCH", method="QR", claimed_name=p.full_name, participant_id=p.id,
                          details={"purpose": purpose, "station_id": station_id})
                    return {"status": "MATCH", "uid": self.uid_of(p), "name": p.full_name, "card": p.nfc_uid,
                            "card_blocked": p.bracelet_status == "BLOCKED", "inside": p.inside, "via": "qr",
                            "ms": int((time.time() - t0) * 1000)}
            time.sleep(0.15)
        return {"status": "NO_QR", "ms": int((time.time() - t0) * 1000)}

    def unblock_card(self, uid: str) -> dict:
        """Deblochează cardul NFC al participantului (din chioșc, cu codul de siguranță)."""
        with SessionLocal() as s:
            p = (s.get(Participant, int(uid[6:])) if uid.startswith("local-") and uid[6:].isdigit()
                 else s.query(Participant).filter(Participant.firebase_uid == uid).first())
            if p is None:
                return {"ok": False, "error": "participant negăsit"}
            p.bracelet_status = "ACTIVE" if p.nfc_uid else "NONE"
            s.commit()
            audit(s, "BRACELET_UNBLOCKED_KIOSK", method="MANUAL", claimed_name=p.full_name, participant_id=p.id)
            if p.firebase_uid and getattr(self.gate, "fb", None) is not None:
                self.gate.fb.update(p.firebase_uid, {"bracelet_status": p.bracelet_status})
            log.info("Card deblocat din chioșc: %s (%s)", p.full_name, p.nfc_uid)
            return {"ok": True, "name": p.full_name, "card": p.nfc_uid}

    def block_card(self, uid: str) -> dict:
        """Blochează cardul NFC al participantului (din chioșc): poarta îl refuză; fața și QR rămân."""
        with SessionLocal() as s:
            p = (s.get(Participant, int(uid[6:])) if uid.startswith("local-") and uid[6:].isdigit()
                 else s.query(Participant).filter(Participant.firebase_uid == uid).first())
            if p is None:
                return {"ok": False, "error": "participant negăsit"}
            p.bracelet_status = "BLOCKED"
            s.commit()
            audit(s, "BRACELET_BLOCKED_KIOSK", method="MANUAL", claimed_name=p.full_name, participant_id=p.id)
            if p.firebase_uid and getattr(self.gate, "fb", None) is not None:
                self.gate.fb.update(p.firebase_uid, {"bracelet_status": "BLOCKED"})
            log.info("Card blocat din chioșc: %s (%s)", p.full_name, p.nfc_uid)
            return {"ok": True, "name": p.full_name, "card": p.nfc_uid}

    def mark_exit(self, participant_id: int) -> dict:
        with SessionLocal() as s:
            p = s.get(Participant, participant_id)
            if p is None:
                return {"ok": False, "error": "participant negăsit"}
            if not p.inside:
                return {"ok": False, "error": f"{p.full_name} nu este înăuntru"}
            p.inside = False
            self.card_ok.discard(self.uid_of(p))     # fața uitată: data viitoare chioșcul cere iar cardul
            forgot = p.face_template is not None or p.face_status == FaceStatus.ENROLLED
            p.face_template = None                   # la ieșire poarta uită fața: următoarea intrare cere cardul
            p.face_status = FaceStatus.NOT_ENROLLED
            p.face_enrolled_at = None
            s.commit()
            audit(s, "EXIT", method="MANUAL", claimed_name=p.full_name, participant_id=p.id,
                  details={"face_deleted": forgot})
            if forgot and getattr(self.gate, "fb", None) is not None:
                self.gate.fb.face_status(p, enrolled=False)
            if getattr(self.gate, "fb", None) is not None:
                self.gate.fb.entry(p, "NFC", direction="out")
            self.record("EXIT", p.full_name, "MANUAL", participant_id=p.id)
            log.info("Ieșire marcată din site: %s (față ștearsă: %s)", p.full_name, forgot)
            return {"ok": True, "name": p.full_name, "face_deleted": forgot}

    # ------------------------------------------------------------ identificare (chioșc / plată)
    def health(self) -> dict:
        with SessionLocal() as s:
            enrolled = s.query(Participant).filter(Participant.face_status == FaceStatus.ENROLLED,
                                                   Participant.face_template.isnot(None)).count()
        return {"camera": self.gate.cam_ready, "depth": self.gate.cam_ready, "model": "sface",
                "enrolled": enrolled, "gate": dict(self.gate_state), "busy": self.gate.cam_owner.locked()}

    def hold(self, seconds: float) -> dict:
        seconds = max(0.0, min(float(seconds), 120.0))
        self.gate.hold_until = time.time() + seconds if seconds else 0.0
        return {"ok": True, "hold_s": seconds}

    def identify(self, purpose: str, station_id: str) -> dict:
        t0 = time.time()
        if not self.gate.cam_ready:
            return {"status": "CAMERA_ERROR"}
        self.gate.hold_until = max(self.gate.hold_until, time.time() + 30)   # poarta nu pornește sesiuni noi
        # dacă poarta servește chiar acum pe cineva, așteptăm să termine (rezultat + pauză), apoi capturăm
        if not self.gate.cam_owner.acquire(timeout=20):
            return {"status": "BUSY"}
        try:
            # chioșc/plată: oprire după 3 imagini bune (liveness 3D neschimbat: ≥ 6 din ultimele 10 cadre LIVE)
            res = capture(self.gate.cam, self.det, self.rec, seconds=5, max_embeddings=3)
        except Exception:
            log.exception("Captură eșuată")
            return {"status": "CAMERA_ERROR"}
        finally:
            self.gate.cam_owner.release()
        out: dict
        if res.verdict == "FRAUD":
            out = {"status": "SPOOF"}
        elif res.verdict == "NO_FACE":
            out = {"status": "NO_FACE"}
        elif res.verdict != "LIVE":
            out = {"status": "TOO_CLOSE" if res.stats.get("dominant") == "TOO_CLOSE" else "UNCERTAIN"}
        else:
            with SessionLocal() as s:
                p, sim, second = self.gate.identify(s, res.embedding)
                margin = sim - second
                if p is not None and sim >= settings.face_id_threshold and margin >= self.gate.id_gap:
                    self.gate.adapt_template(s, p, res.embedding, sim)   # aceleași praguri ca la poartă
                    if self.eco is not None:
                        self.eco.seen(p.id, PURPOSE_ZONE.get(purpose, "chiosc"), purpose)
                    out = {"status": "MATCH", "uid": self.uid_of(p), "name": p.full_name, "card": p.nfc_uid,
                           "card_blocked": p.bracelet_status == "BLOCKED", "inside": p.inside,
                           # cardul e deja dovedit: la înregistrarea feței la poartă s-a cerut cardul
                           "card_verified": self.uid_of(p) in self.card_ok or p.inside,
                           "similarity": round(sim, 3), "margin": round(margin, 3)}
                elif p is not None and sim >= settings.face_id_threshold:
                    out = {"status": "UNCERTAIN", "similarity": round(sim, 3), "margin": round(margin, 3)}
                else:
                    out = {"status": "NO_MATCH", "similarity": round(sim, 3)}
                audit(s, f"FACE_IDENTIFY_{out['status']}", method="FACE",
                      claimed_name=out.get("name"), participant_id=p.id if out["status"] == "MATCH" else None,
                      similarity=sim, details={"purpose": purpose, "station_id": station_id})
        out["ms"] = int((time.time() - t0) * 1000)
        log.info("identify %s/%s -> %s", purpose, station_id, out)
        return out

    # ------------------------------------------------------------ server HTTP
    def start(self) -> "FaceService":
        svc = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _cors(self):
                origin = (self.headers.get("Origin") or "").rstrip("/")
                public = self.path.startswith("/app/")          # aplicația (telefoane din Wi-Fi): orice origine
                if origin and (public or not svc.origins or origin in svc.origins):
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Station-Key, X-Ticket-Token")
                    self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                    self.send_header("Access-Control-Allow-Private-Network", "true")

            def _json(self, code: int, obj: dict):
                body = json.dumps(obj, ensure_ascii=False).encode()
                self.send_response(code)
                self._cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _authorized(self) -> bool:
                if self.path.startswith("/app/"):              # aplicația: autentificare cu tokenul biletului
                    return True
                if svc.key and self.headers.get("X-Station-Key") != svc.key:
                    self._json(401, {"error": "cheie de stație greșită"})
                    return False
                return True

            def _eco(self, verb: str, u, body: dict):
                eco = svc.eco
                if eco is None:
                    return self._json(503, {"error": "Ecosistemul nu e pornit"})
                tok = self.headers.get("X-Ticket-Token", "")
                q = parse_qs(u.query)
                try:
                    r = {
                        ("GET", "/app/catalog"): lambda: eco.catalog(),
                        ("GET", "/app/me"): lambda: eco.me(tok),
                        ("GET", "/app/map"): lambda: eco.app_map(tok),
                        ("POST", "/app/tickets"): lambda: eco.buy_ticket(body),
                        ("POST", "/app/selfie"): lambda: eco.selfie(tok, str(body.get("image", ""))),
                        ("POST", "/app/id-photo"): lambda: eco.id_photo(tok, str(body.get("image", ""))),
                        ("POST", "/app/block"): lambda: eco.set_blocked(tok, True),
                        ("POST", "/app/unblock"): lambda: eco.set_blocked(tok, False),
                        ("POST", "/app/topup"): lambda: eco.app_topup(tok, body.get("amount", 0)),
                        ("POST", "/app/order"): lambda: eco.app_order(tok, body.get("items") or []),
                        ("GET", "/eco/catalog"): lambda: eco.catalog(),
                        ("GET", "/eco/people"): lambda: {"people": eco.people()},
                        ("GET", "/eco/stats"): lambda: eco.stats(),
                        ("GET", "/eco/account"): lambda: eco.account(q.get("uid", [""])[0]),
                        ("POST", "/eco/charge"): lambda: eco.charge(str(body.get("uid", "")), body.get("items") or [],
                                                                    str(body.get("station", "bar"))[:24]),
                        ("POST", "/eco/topup"): lambda: eco.topup(str(body.get("uid", "")), body.get("amount", 0),
                                                                  str(body.get("station", "chiosc"))[:24]),
                    }.get((verb, u.path))
                    if r is None:
                        return self._json(404, {"error": "negăsit"})
                    return self._json(200, r())
                except EcoError as e:
                    return self._json(400, {"ok": False, "error": str(e)})
                except (TypeError, ValueError):
                    return self._json(400, {"ok": False, "error": "Date invalide"})
                except Exception:
                    log.exception("eco %s %s", verb, u.path)
                    return self._json(500, {"ok": False, "error": "Eroare pe placă"})

            def do_OPTIONS(self):
                self.send_response(204)
                self._cors()
                self.end_headers()

            def do_GET(self):
                if not self._authorized():
                    return
                u = urlparse(self.path)
                if u.path == "/health":
                    return self._json(200, svc.health())
                if u.path == "/gate/log":
                    return self._json(200, svc.gate_log())
                if u.path.startswith("/app/") or u.path.startswith("/eco/"):
                    return self._eco("GET", u, {})
                if u.path == "/qr/last":
                    return self._json(200, svc.qr_last())
                if u.path == "/gate/events":
                    try:
                        after = int(parse_qs(u.query).get("after", ["0"])[0])
                    except ValueError:
                        after = 0
                    return self._json(200, svc.events_after(after))
                self._json(404, {"error": "negăsit"})

            def do_POST(self):
                if not self._authorized():
                    return
                u = urlparse(self.path)
                limit = 8 * 1024 * 1024 if u.path in ("/app/selfie", "/app/id-photo") else 16384
                n = int(self.headers.get("Content-Length") or 0)
                if n > limit:
                    return self._json(413, {"error": "Fișier prea mare"})
                try:
                    body = json.loads(self.rfile.read(n) or b"{}")
                except ValueError:
                    return self._json(400, {"error": "JSON invalid"})
                if u.path == "/gate/exit":
                    try:
                        pid = int(body.get("participant_id"))
                    except (TypeError, ValueError):
                        return self._json(400, {"error": "participant_id lipsă"})
                    return self._json(200, svc.mark_exit(pid))
                if u.path == "/card":
                    return self._json(200, svc.check_card(str(body.get("uid", ""))[:64], float(body.get("seconds", 15))))
                if u.path.startswith("/app/") or u.path.startswith("/eco/"):
                    return self._eco("POST", u, body)
                if u.path == "/qr/create":
                    return self._json(200, svc.qr_create(str(body.get("name", ""))))
                if u.path == "/gate/unblock":
                    return self._json(200, svc.unblock_card(str(body.get("uid", ""))[:64]))
                if u.path == "/gate/block":
                    return self._json(200, svc.block_card(str(body.get("uid", ""))[:64]))
                if u.path == "/hold":
                    try:
                        return self._json(200, svc.hold(body.get("seconds", 60)))
                    except (TypeError, ValueError):
                        return self._json(400, {"error": "seconds invalid"})
                if u.path == "/identify-qr":
                    purpose = str(body.get("purpose", "kiosk"))[:16]
                    station = str(body.get("station_id", "-"))[:40]
                    try:
                        secs = float(body.get("seconds", 20))
                    except (TypeError, ValueError):
                        secs = 20.0
                    return self._json(200, svc.identify_qr(purpose, station, secs))
                if u.path == "/identify":
                    purpose = str(body.get("purpose", "kiosk"))[:16]
                    station = str(body.get("station_id", "-"))[:40]
                    return self._json(200, svc.identify(purpose, station))
                self._json(404, {"error": "negăsit"})

        self.httpd = ThreadingHTTPServer((self.host, self.port), Handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, name="face-service", daemon=True).start()
        log.info("Serviciul facial pornit pe http://%s:%d (cheie: %s, origini: %s)", self.host, self.port,
                 "da" if self.key else "nu", ", ".join(sorted(self.origins)) or "oricare")
        return self

    def stop(self):
        if self.httpd:
            self.httpd.shutdown()
