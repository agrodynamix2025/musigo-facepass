#!/usr/bin/env python3
"""FacePass — poarta interactivă (Astra S + RC522 + WM8960 + LED-uri/servo/display pe MCU).

Rulare:   ~/facepass/venv/bin/python ~/facepass/gate_interactive.py [--trigger camera|manual]

Flux (fără microfon — poarta doar vorbește pe difuzor):
  cineva se apropie (< APPROACH_DISTANCE_MM, implicit 1.2 m) -> „Priviți în cameră” -> captură cu liveness 3D
  -> identificare 1:N printre fețele înregistrate:
     recunoscut  -> „Bine ați venit, <nume>!” + barieră (fără card)
     necunoscut  -> cere cardul RC522 -> participant fără față: înregistrare (SFace criptat) + barieră;
                    participant cu față: verificare 1:1 (fraudă dacă fața nu e a titularului cardului)
  poză / ecran -> alarmă. Totul ajunge în jurnalul de audit.

Comenzi în terminal (pentru teste fără card):
  nfc Jianu Ioan     simulează un card cu textul NDEF dat
  enter              (gol, în modul --trigger manual) pornește o interacțiune
  q                  ieșire
"""
from __future__ import annotations

import argparse
import logging
import os
import queue
import sys
import threading
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)

import numpy as np  # noqa: E402
from rapidfuzz import fuzz, process  # noqa: E402
from rapidfuzz.utils import default_process  # noqa: E402

from backend.config import settings  # noqa: E402
from backend.db import FaceStatus, Participant, SessionLocal, audit, init_db, utcnow  # noqa: E402
from backend.services import hardware_io as hwio  # noqa: E402
from backend.services.astra_camera import AstraCamera  # noqa: E402
from backend.services.crypto import decrypt_embedding, encrypt_embedding  # noqa: E402
from backend.services.face_capture import HINTS, capture  # noqa: E402
from backend.services.firebase_bridge import FirebaseBridge  # noqa: E402
from backend.services.face_engine import SFACE_PATH, SFaceRecognizer, YuNetDetector, largest_face  # noqa: E402
from backend.services.nfc_rc522 import NfcRead, NfcReader  # noqa: E402
from backend.services.qr_reader import QrScanner  # noqa: E402
from backend.services.preview_server import Preview  # noqa: E402
from backend.services.face_service import FaceService  # noqa: E402
from backend.services.voice_io import Speaker, set_speaker_max_volume  # noqa: E402

log = logging.getLogger("facepass.gate")

FB: FirebaseBridge | None = None
FS: FaceService | None = None          # jurnalul live al porții pentru site
_db_audit = audit


def audit(s, event: str, **kw):  # noqa: F811 — jurnal local + copie în Firebase
    entry = _db_audit(s, event, **kw)
    if FS is not None:
        FS.record(event, kw.get("claimed_name"), kw.get("method"), kw.get("similarity"), kw.get("participant_id"))
    if FB is not None and FB.enabled:
        p = s.get(Participant, kw["participant_id"]) if kw.get("participant_id") else None
        FB.audit_event(event, p, kw.get("method"), kw.get("similarity"), kw.get("details"),
                       name=kw.get("claimed_name"))
    return entry


def greet_name(p) -> str:
    """Numele rostit/afișat la poartă. GREET_NAMES="Jianu Ioan=Robert;..." schimbă doar salutul;
    numele de pe card și din evidențe rămâne cel real."""
    for pair in os.environ.get("GREET_NAMES", "").split(";"):
        k, _, v = pair.partition("=")
        if k.strip() and v.strip() and k.strip().casefold() == (p.full_name or "").casefold():
            return v.strip()
    return p.full_name


MSG = {
    "already_inside": "Sunteți deja înregistrat în interiorul festivalului. Pentru a intra din nou, ieșiți mai întâi.",
    "card_blocked": "Atenție! Card raportat furat. Acces refuzat.",
    "card_only": ("Bine ați venit, {name}! Ați intrat cu cardul. Dacă doriți acces cu fața, "
                  "activați acordul în aplicația FacePass."),
    "welcome": "Bun venit! Vă rugăm să priviți în cameră.",
    "welcome_back": "Bine ați venit, {name}!",
    "need_card_first": "Bun venit! Apropiați cardul.",
    "need_card": "Vă rog să apropiați cardul.",
    "card_mismatch": "Cardul nu corespunde. Acces refuzat.",
    "need_card_timeout": "Nu am primit cardul.",
    "card_unknown": "Card necunoscut.",
    "ticket_invalid": "Bilet invalid.",
    "no_face": "Nu v-am putut verifica.",
    "retry": "Încercăm din nou. Priviți în cameră.",
    "enroll_intro": "Priviți camera.",
    "enroll_ok": "Bine ați venit, {name}!",
    "verify_intro": "Priviți camera.",
    "verify_ok": "Bine ați venit, {name}!",
    "verify_retry": "Vă rugăm să priviți încă o dată drept spre cameră.",
    "verify_inconclusive": "Verificarea nu a reușit. Vă rugăm să mergeți la ghișeu pentru asistență.",
    "fraud_mismatch": "Alertă! Fața nu corespunde cardului. Acces refuzat.",
    "fraud_spoof": "Alertă! Imagine sau ecran detectat. Acces refuzat.",
}

# Identificare 1:N: cea mai bună potrivire trebuie să treacă pragul și să se distanțeze de a doua
ID_GAP = 0.08


class Gate:
    def __init__(self, trigger: str = "camera", preview_port: int = 8080, preview_host: str = "0.0.0.0",
                 keep_faces: bool = False, face_port: int = 8000):
        self.keep_faces = keep_faces
        self.face_port, self.face_service = face_port, None
        self.cam_owner = threading.Lock()          # camera: ori poarta, ori o cerere de la chioșc/plată
        self.cam_ready = False
        self.hold_until = 0.0                      # chioșcul/plata țin camera: poarta nu pornește sesiuni
        self.quiet_until = 0.0                     # cineva deja înăuntru stă în fața camerei: poarta tace
        self.qr = None                             # cititor QR (camera 3D), pornit în run()
        self.pending_card = None                   # card apropiat oricând (cititorul e citit continuu)
        self._nfc_t = 0.0
        self.need_card: set[int] = set()           # fețe păstrate de la rularea trecută: prima trecere cere cardul
        self.leave_watch = False                   # după intrare: tăcere până pleacă persoana din cadru
        self._clear_since = None
        self.id_gap = ID_GAP
        self.preview_port, self.preview_host, self.preview = preview_port, preview_host, None
        self.coaching = threading.Event()
        self._coach_reset = False
        self.trigger = trigger
        self.events: queue.Queue[tuple[str, str]] = queue.Queue()
        self.hw = hwio.HardwareIO()
        self.nfc = NfcReader()
        self.voice = Speaker()
        self.fb = FirebaseBridge()                   # doar difuzorul: poarta nu mai ascultă (fără microfon / STT)
        self.det = YuNetDetector()
        self.rec = SFaceRecognizer()
        self.cam = AstraCamera()
        with SessionLocal() as s:
            self.guest_names = [p.full_name for p in s.query(Participant).all()]
        self.running = True

    # ------------------------------------------------------------ intrări
    def stdin_loop(self):
        for line in sys.stdin:
            line = line.strip()
            if line in ("q", "quit", "exit"):
                self.running = False
                self.events.put(("quit", ""))
                break
            if line.lower().startswith("nfc "):
                self.nfc.simulate(line[4:].strip())
            elif line == "":
                self.events.put(("trigger", ""))

    def wait_approach(self) -> bool:
        """Așteaptă ca o persoană să se apropie (față detectată la < prag) 3 cadre la rând."""
        hits = 0
        while self.running:
            if self.trigger == "manual":
                try:
                    ev, _ = self.events.get(timeout=0.5)
                    if ev == "trigger":
                        return True
                    if ev == "quit":
                        return False
                except queue.Empty:
                    pass
                continue
            if self.cam_owner.locked() or time.time() < max(self.hold_until, self.quiet_until):
                hits = 0
                time.sleep(0.1)
                continue
            if time.time() - self._nfc_t >= 0.1:     # NFC citit continuu: cardul pornește imediat sesiunea
                self._nfc_t = time.time()
                card = self.poll_token()
                if card:
                    self.pending_card, self.leave_watch = card, False
                    return True
            bgr, depth = self.cam.read()
            face = largest_face(self.det.detect(bgr))
            if self.leave_watch:                     # cine tocmai a intrat stă încă aici: nicio sesiune, nicio voce
                hits = 0
                if face is None or face[2] < 90:
                    self._clear_since = self._clear_since or time.time()
                    if time.time() - self._clear_since > 2:
                        self.leave_watch, self._clear_since = False, None
                        log.info("Persoana a plecat din fața camerei — poarta e din nou activă")
                else:
                    self._clear_since = None
                continue
            if face is not None:
                x, y, w, h = face[:4].astype(int)
                roi = depth[max(y, 0):max(y + h, 0), max(x, 0):max(x + w, 0)]
                d = float(np.median(roi[roi > 0])) if roi.size and (roi > 0).any() else 0.0
                close = (0 < d < settings.approach_distance_mm) or w > 180   # față foarte mare = foarte aproape
                hits = hits + 1 if close else 0
            else:
                hits = 0
            if hits >= 3:
                return True
            try:                                     # permite și comenzi din terminal în modul camera
                ev, _ = self.events.get_nowait()
                if ev == "trigger":
                    return True
                if ev == "quit":
                    return False
            except queue.Empty:
                pass
        return False

    # ------------------------------------------------------------ ghidare distanță (voce)
    COACH = {
        "near": "Sunteți prea aproape. Vă rog să faceți un pas înapoi.",
        "far": "Vă rog să vă apropiați puțin de cameră.",
        "noface": "Vă rog să priviți spre cameră.",
        "good": "Distanța este bună. Rămâneți așa și priviți drept în cameră.",
    }

    def capture_face(self, seconds: float):
        """Captură facială cu ghidare vocală a distanței cât timp rulează."""
        self._coach_reset = True   # ghidarea vocală a distanței e oprită
        try:
            return capture(self.cam, self.det, self.rec, seconds=seconds)
        finally:
            self.coaching.clear()

    def say_hint(self, hint: str):
        """Dezactivat: poarta nu dă indicații vocale (mod citire, fără să „bată la cap”)."""
        if True:
            return
        if self.preview is not None and hint in (HINTS["TOO_CLOSE"], HINTS["TOO_FAR"]):
            return
        self.voice.say(hint)

    def coach_loop(self):
        """Citește distanța din previzualizare și spune pe difuzor unde să se miște persoana."""
        zone = since = last_said = None
        last_t, good_said = 0.0, False
        while self.running:
            time.sleep(0.25)
            if not self.coaching.is_set():
                continue
            if self._coach_reset:
                zone = since = last_said = None
                last_t, good_said, self._coach_reset = 0.0, False, False
            info = self.preview.info
            d = info.get("distance_cm") or 0
            z = "noface" if not info.get("face") else "near" if d < 60 else "far" if d > 100 else "good"
            now = time.time()
            if z != zone:
                zone, since = z, now
                continue
            if now - since < (2.0 if z == "noface" else 0.9):     # poziția trebuie să se mențină
                continue
            if z == "good":
                if not good_said:
                    good_said, last_said = True, z
                    self.voice.say(self.COACH[z])
            elif last_said != z or now - last_t > 5.0:
                last_said, last_t = z, now
                self.voice.say(self.COACH[z])

    def _resolve_card(self, card) -> str | None:
        with SessionLocal() as s:
            if card.text:
                return card.text.strip()
            if card.uid:                              # card fără NDEF, dar cu UID învățat anterior
                p = s.query(Participant).filter(Participant.nfc_uid == card.uid).first()
                if p:
                    return p.full_name
        return None

    def _match_guest(self, s, name: str) -> Participant | None:
        p = s.query(Participant).filter(Participant.full_name == name).first()
        if p:
            return p
        names = [n for (n,) in s.query(Participant.full_name).all()]
        best = process.extractOne(name, names, scorer=fuzz.token_set_ratio, processor=default_process)
        if best and best[1] >= 90:                    # „IOAN JIANU” / fără diacritice etc.
            return s.query(Participant).filter(Participant.full_name == best[0]).first()
        return None

    # ------------------------------------------------------------ fluxul principal
    def card_then_face(self, s, p: Participant, sim: float, res0):
        """Fața e cunoscută de la rularea trecută, dar prima trecere după repornire cere și cardul."""
        log.info("Recunoscut %s (%.3f) — prima trecere după repornire: cer cardul", p.full_name, sim)
        self.hw.set_state(hwio.STATE_SCANNING, "CARD")
        self.voice.say(MSG["need_card"])
        card = self.nfc.wait_for_card(timeout=15)
        if not card:
            self.hw.set_state(hwio.STATE_ERROR, "Card necesar")
            self.voice.say(MSG["need_card_timeout"])
            audit(s, "UNKNOWN_FACE_NO_CARD", method="FACE", claimed_name=p.full_name, participant_id=p.id)
            return
        if p.nfc_uid and card.uid != p.nfc_uid:
            self.hw.set_state(hwio.STATE_ERROR, "Card gresit")
            self.voice.say(MSG["card_mismatch"])
            audit(s, "CARD_MISMATCH", method="NFC", claimed_name=p.full_name, participant_id=p.id,
                  details={"card": card.uid})
            return
        if not p.nfc_uid and card.uid and not card.uid.startswith("SIM-"):
            p.nfc_uid = card.uid
            s.commit()
        if self.refuse_reason(s, p, "NFC"):          # card blocat → alarmă etc.
            return
        self.need_card.discard(p.id)
        self.adapt_template(s, p, res0.embedding, sim)
        self.admit(s, p, "NFC", sim, res0.stats, MSG["welcome_back"].format(name=greet_name(p)))

    def quick_recognize(self, s):
        """Identificare tăcută (fără voce, fără ghidare): cine e deja înăuntru nu e deranjat."""
        try:
            res = capture(self.cam, self.det, self.rec, seconds=2.5, max_embeddings=2)
        except Exception:
            log.exception("Captură tăcută eșuată")
            return None, None
        if res.verdict != "LIVE":
            return None, res
        p, sim, second = self.identify(s, res.embedding)
        if p is not None and sim >= settings.face_id_threshold and sim - second >= ID_GAP:
            return (p, sim), res
        return None, res

    def poll_token(self):
        """Card NFC apropiat sau cod QR FacePass arătat camerei 3D (fără așteptare)."""
        card = self.nfc.poll()
        if card is None and self.qr is not None:
            code = self.qr.take()
            if code:
                log.info("Cod QR FacePass citit: %s", code)
                card = NfcRead(uid=f"QR:{code}", text=code, source="qr")
        return card

    def session(self):
        """Mod citire continuă: cardul apropiat oricând pornește sesiunea; fața cunoscută intră direct.
        Fără mesaje care cer ceva și fără timeout: dacă nu se poate decide, poarta rămâne în citire, în liniște."""
        card, self.pending_card = self.pending_card, None
        card = card or self.poll_token()
        with SessionLocal() as s:
            if card is not None:                     # cardul a fost apropiat: îl folosim direct, fără întrebări
                return self.card_path(s, card=card)
            found, res0 = self.quick_recognize(s)
            card = self.poll_token()                 # cardul/QR-ul arătat chiar în timpul capturii are prioritate
            if card is not None:
                return self.card_path(s, card=card)
            if found:
                p, sim = found
                if p.id in self.need_card:
                    log.info("Recunoscut %s (%.3f) — prima trecere după repornire: aștept cardul, în liniște",
                             p.full_name, sim)
                    self.leave_watch = True
                    return
                if p.inside:
                    log.info("%s e deja înăuntru (similaritate %.3f) — ignor în liniște", p.full_name, sim)
                    self.leave_watch = True
                    return
                log.info("Recunoscut: #%d %s (similaritate %.3f)", p.id, p.full_name, sim)
                self.adapt_template(s, p, res0.embedding, sim)
                return self.grant(s, p, "FACE", sim, res0.stats, MSG["welcome_back"].format(name=greet_name(p)))
            if res0 is not None and res0.verdict == "FRAUD":
                return self.alarm(s, None, "FACE", "FRAUD_SPOOF", MSG["fraud_spoof"], None, res0.stats,
                                  "Poza/ecran detectat!")
            if res0 is not None and res0.verdict == "LIVE":
                log.info("Față necunoscută — aștept cardul, în liniște")
                self.leave_watch = True
                return
            log.info("Captură neclară (%s) — reîncerc în liniște", res0.verdict if res0 else "-")

    @staticmethod
    def adapt_template(s, p: Participant, emb, sim: float):
        """După o recunoaștere sigură, șablonul se apropie puțin de imaginea nouă (recunoaștere tot mai bună)."""
        if emb is None or sim < settings.face_adapt_threshold or not p.face_template:
            return
        try:
            t = decrypt_embedding(p.face_template)
            t = 0.8 * t + 0.2 * emb
            p.face_template = encrypt_embedding(t / (np.linalg.norm(t) + 1e-9))
            s.commit()
        except Exception:
            log.exception("Adaptarea șablonului a eșuat")

    def identify(self, s, emb) -> tuple[Participant | None, float, float]:
        """Compară fața cu toți participanții care au fața înregistrată: (cel mai apropiat, scor, al doilea scor)."""
        scores = []
        rows = s.query(Participant).filter(Participant.face_status == FaceStatus.ENROLLED,
                                           Participant.face_template.isnot(None)).all()
        for p in rows:
            try:
                scores.append((SFaceRecognizer.cosine(emb, decrypt_embedding(p.face_template)), p))
            except Exception:
                log.exception("Șablon facial ilizibil pentru #%d", p.id)
        scores.sort(key=lambda t: t[0], reverse=True)
        if not scores:
            return None, 0.0, 0.0
        return scores[0][1], scores[0][0], (scores[1][0] if len(scores) > 1 else 0.0)

    def blocked_alarm(self, s, p: Participant, method: str, sim=None):
        """Card raportat pierdut/furat, folosit de altcineva: ecran roșu, sirenă, mesaj vocal."""
        log.warning("🚨 Card blocat folosit la poartă: %s (%s), similaritate %s", p.full_name, p.nfc_uid, sim)
        self.hw.set_state(hwio.STATE_FRAUD, "Card furat!")
        audit(s, "BRACELET_BLOCKED", method=method, claimed_name=p.full_name, participant_id=p.id, similarity=sim)
        self.voice.siren(2.0)
        self.voice.say(MSG["card_blocked"])

    def refuse_reason(self, s, p: Participant, method: str, check_blocked: bool = True) -> bool:
        """Verificările de acces înainte de barieră. Întoarce True dacă accesul a fost refuzat (și anunțat)."""
        if not p.ticket_valid:
            reason, msg, event = "Bilet invalid", MSG["ticket_invalid"], "TICKET_INVALID"
        elif check_blocked and method in ("NFC", "QR") and p.bracelet_status == "BLOCKED":
            self.blocked_alarm(s, p, method)
            return True
        elif settings.anti_passback and p.inside:
            reason, msg, event = "Deja in interior", MSG["already_inside"], "ALREADY_INSIDE"
        else:
            return False
        log.info("Acces refuzat pentru %s: %s", p.full_name, event)
        self.hw.set_state(hwio.STATE_ERROR, reason)
        self.voice.say(msg)
        audit(s, event, method=method, claimed_name=p.full_name, participant_id=p.id)
        return True

    def admit(self, s, p: Participant, method: str, sim, stats, message: str, event: str = "ACCESS_GRANTED"):
        """Acces permis: barieră sus, `inside` (anti-passback), intrare în istoricul din aplicație."""
        p.inside = True
        self.need_card.discard(p.id)
        s.commit()
        self.hw.set_state(hwio.STATE_SUCCESS, greet_name(p))       # ecran verde + barieră sus 5 s
        audit(s, event, method=method, claimed_name=p.full_name, participant_id=p.id,
              similarity=sim, details={"liveness": stats} if stats else None)
        self.fb.entry(p, method)
        self.voice.say(message)

    def grant(self, s, p: Participant, method: str, sim, stats, message: str):
        if self.refuse_reason(s, p, method):
            return
        self.admit(s, p, method, sim, stats, message)

    def card_path(self, s, first: bool = False, card=None):
        """Fața nu e cunoscută: cardul spune cine e persoana; apoi înregistrăm fața sau o verificăm 1:1."""
        if card is None:
            self.hw.set_state(hwio.STATE_SCANNING, "CARD")       # ecran: „Apropiati cardul”
            self.voice.say(MSG["need_card_first"] if first else MSG["need_card"])
            card = self.nfc.wait_for_card(timeout=15)
        if not card:
            self.hw.set_state(hwio.STATE_ERROR, "Card necesar")
            self.voice.say(MSG["need_card_timeout"])
            audit(s, "UNKNOWN_FACE_NO_CARD", method="FACE")
            return
        method = "QR" if card.source == "qr" else "NFC"
        if method == "QR":                                # cod QR FacePass: codul biletului (semnătură verificată)
            name = None
            p = s.query(Participant).filter(Participant.ticket_code == card.text).first()
        else:
            name = self._resolve_card(card)
            p = self._match_guest(s, name) if name else None
        if p is None:
            self.hw.set_state(hwio.STATE_ERROR, "Cod necunoscut" if method == "QR" else "Card necunoscut")
            self.voice.say(MSG["card_unknown"])
            audit(s, "NOT_FOUND", method=method, claimed_name=name, details={"card": card.uid})
            return
        if method == "NFC" and card.uid and not card.uid.startswith("SIM-") and p.nfc_uid is None:
            if s.query(Participant).filter(Participant.nfc_uid == card.uid).first() is None:
                p.nfc_uid = card.uid                      # învățăm UID-ul cardului la prima scanare
                s.commit()
                if p.firebase_uid and settings.firebase_push_nfc:
                    self.fb.update(p.firebase_uid, {"nfc_uid": card.uid, "bracelet_status": "ACTIVE"})
        log.info("Participant: #%d %s (%s), față: %s, acord: %s, înăuntru: %s", p.id, p.full_name, method,
                 p.face_status.value, p.face_consent, p.inside)
        has_face = p.face_status == FaceStatus.ENROLLED and p.face_template is not None
        # card blocat, dar titularul are fața înregistrată: decide fața (titularul intră, altcineva → alarmă)
        if self.refuse_reason(s, p, method, check_blocked=not has_face):
            return
        if not has_face:
            if not (p.face_consent or settings.face_consent_default):
                # fără acord în aplicație nu se înregistrează nicio față: intră doar cu cardul
                return self.admit(s, p, method, None, None, MSG["card_only"].format(name=greet_name(p)))
            self.hw.set_state(hwio.STATE_SCANNING, greet_name(p))  # ecran: nume + „Priveste in camera...”
            self.enroll(s, p, method)
        else:
            self.hw.set_state(hwio.STATE_SCANNING, greet_name(p))
            # cardul e al cuiva cu fața înregistrată, dar fața n-a fost recunoscută: verificare 1:1
            self.verify(s, p, method, blocked=p.bracelet_status == "BLOCKED")

    def enroll(self, s, p: Participant, method: str):
        for attempt in range(2):
            res = self.capture_face(seconds=5)
            log.info("Captură înrolare: %s %s", res.verdict, res.stats)
            if res.verdict == "LIVE":
                p.face_template = encrypt_embedding(res.embedding)
                p.face_status = FaceStatus.ENROLLED
                p.face_enrolled_at = utcnow()           # acordul (face_consent) vine din aplicație
                s.commit()
                self.fb.face_status(p, enrolled=True)
                return self.admit(s, p, method, None, res.stats, MSG["enroll_ok"].format(name=greet_name(p)),
                                  event="ENROLLED")
            if res.verdict == "FRAUD":
                return self.alarm(s, p, method, "FRAUD_SPOOF_ENROLL", MSG["fraud_spoof"], None, res.stats,
                                  "Poza/ecran detectat!")
            if attempt == 0:
                self.say_hint(res.hint)
        self.hw.set_state(hwio.STATE_ERROR, "Incercati din nou")
        audit(s, "ENROLL_FAILED", method=method, claimed_name=p.full_name, participant_id=p.id)

    def verify(self, s, p: Participant, method: str, blocked: bool = False):
        """1:1 fața ↔ titularul cardului/QR-ului.
        - fața titularului (scor ≥ prag de verificare) → acces, CHIAR DACĂ cardul e blocat;
        - clar altă persoană (scor < prag de fraudă) → alarmă (card blocat: alarmă de card furat);
        - zonă gri → mai încearcă (până la 3 capturi), fără alarmă; la final „Încercați din nou”;
        - nicio față clară: card blocat → alarmă (cineva ascunde fața cu un card furat), altfel reîncercare."""
        template = decrypt_embedding(p.face_template)
        thr, fraud = settings.face_verify_threshold, settings.face_fraud_threshold
        sim, best, live_seen = None, None, False
        for attempt in range(3):
            res = self.capture_face(seconds=5)
            log.info("Captură verificare %d: %s %s", attempt + 1, res.verdict, res.stats)
            if res.verdict == "FRAUD":
                return self.alarm(s, p, method, "FRAUD_SPOOF", MSG["fraud_spoof"], None, res.stats,
                                  "Poza/ecran detectat!")
            if res.verdict != "LIVE":
                self.hw.set_state(hwio.STATE_SCANNING, "Priviti camera")
                continue
            live_seen = True
            sim = SFaceRecognizer.cosine(res.embedding, template)
            best = sim if best is None else max(best, sim)
            log.info("Similaritate cu %s: %.3f (prag %.2f, fraudă < %.2f)%s", p.full_name, sim, thr, fraud,
                     " — card BLOCAT" if blocked else "")
            if sim >= thr:
                self.adapt_template(s, p, res.embedding, sim)   # șablonul se apropie de imaginea camerei 3D
                if blocked:
                    log.info("Card blocat, dar e fața titularului %s — acces permis", p.full_name)
                    audit(s, "BLOCKED_CARD_OWNER_FACE", method=method, claimed_name=p.full_name,
                          participant_id=p.id, similarity=sim)
                return self.admit(s, p, method, sim, res.stats, MSG["verify_ok"].format(name=greet_name(p)))
            if sim < fraud:                                # clar altă persoană
                if blocked:
                    return self.blocked_alarm(s, p, method, sim)
                return self.alarm(s, p, method, "FRAUD_FACE_MISMATCH", MSG["fraud_mismatch"], sim, res.stats,
                                  "Fata nu corespunde!")
            log.info("Zonă gri (%.3f) — mai încerc, fără alarmă", sim)
            self.hw.set_state(hwio.STATE_SCANNING, "Priviti drept")
        if blocked and not live_seen:                      # card blocat și nicio față vie: probabil card furat
            return self.blocked_alarm(s, p, method, sim)
        self.hw.set_state(hwio.STATE_ERROR, "Incercati din nou")
        audit(s, "VERIFY_FAILED", method=method, claimed_name=p.full_name, participant_id=p.id, similarity=best)
        log.info("Verificare neconcludentă pentru %s (cel mai bun scor %s) — fără alarmă", p.full_name,
                 f"{best:.3f}" if best is not None else "-")

    def alarm(self, s, p, method, event, message, sim, stats, reason="Tentativa de frauda"):
        who = p.full_name if p else "persoană neidentificată"
        log.warning("🚨 %s pentru %s (similaritate %s)", event, who, sim)
        self.hw.set_state(hwio.STATE_FRAUD, reason)   # ecran roșu + motiv, LED roșu intermitent, barieră jos imediat
        audit(s, event, method=method, claimed_name=p.full_name if p else None,
              participant_id=p.id if p else None, similarity=sim, details={"liveness": stats})
        self.voice.siren(2.0)
        self.voice.say(message)

    def wait_leave(self, timeout: float = 15.0):
        """După o interacțiune: așteaptă să plece persoana (fără față aproape 2 s) sau timeout."""
        end, clear_since = time.time() + timeout, None
        while time.time() < end and self.trigger == "camera":
            bgr, _ = self.cam.read()
            face = largest_face(self.det.detect(bgr))
            if face is None or face[2] < 90:
                clear_since = clear_since or time.time()
                if time.time() - clear_since > 2:
                    return
            else:
                clear_since = None

    def unblock_cards(self):
        with SessionLocal() as s:
            for p in s.query(Participant).filter(Participant.bracelet_status == "BLOCKED",
                                                 Participant.firebase_uid.is_(None)):
                p.bracelet_status = "NONE"
                log.info("🔓 Card deblocat la pornire: %s (%s)", p.full_name, p.nfc_uid)
            s.commit()

    def wipe_faces(self):
        """La pornirea porții nu rămâne nicio față salvată: toate șabloanele biometrice se șterg.
        Lista de invitați, biletele și UID-urile cardurilor rămân."""
        with SessionLocal() as s:
            rows = s.query(Participant).filter((Participant.face_template.isnot(None)) |
                                               (Participant.face_status == FaceStatus.ENROLLED)).all()
            for p in rows:
                self.fb.face_status(p, enrolled=False)
                p.face_template = None
                p.face_status = FaceStatus.NOT_ENROLLED
                p.face_enrolled_at = None
                if not p.firebase_uid:            # acordul conturilor de pe site rămâne cel din aplicație
                    p.face_consent = False
            # la pornire, cardurile raportate pierdute/furate din chioșc se deblochează
            # (conturile de pe site își păstrează starea din aplicație)
            blocked = s.query(Participant).filter(Participant.bracelet_status == "BLOCKED",
                                                  Participant.firebase_uid.is_(None)).all()
            for p in blocked:
                p.bracelet_status = "NONE"
                log.info("🔓 Card deblocat la pornire: %s (%s)", p.full_name, p.nfc_uid)
            s.commit()
            audit(s, "FACES_WIPED", method="SYSTEM", details={"count": len(rows), "cards_unblocked": len(blocked)})
        log.info("🧹 Date biometrice șterse la pornire: %d fețe", len(rows))

    def run(self):
        init_db()
        global FB
        FB = self.fb.start()
        if self.fb.enabled and not self.fb.ready.wait(timeout=15):
            log.warning("Firebase: primul snapshot întârzie — pornesc cu datele locale")
        if not self.keep_faces:
            self.wipe_faces()
        else:
            self.unblock_cards()
            with SessionLocal() as s:
                self.need_card = {p.id for p in s.query(Participant).filter(
                    Participant.face_status == FaceStatus.ENROLLED, Participant.face_template.isnot(None))}
            log.info("Fețe păstrate: %d — prima trecere a fiecăruia cere cardul", len(self.need_card))
        self.hw.set_state(hwio.STATE_IDLE)
        set_speaker_max_volume()
        self.voice.start()
        self.cam.open()
        self.cam.start_grabber()             # cadre continue: poarta + previzualizarea web
        self.cam_ready = True
        self.last_state, self.last_outcome, self.last_end = hwio.STATE_IDLE, hwio.STATE_IDLE, 0.0
        hw_track = self.hw.set_state

        def track_state(state, text=""):      # rezultatul ultimei interacțiuni decide pauza de după ea
            self.last_state = state
            return hw_track(state, text)

        self.hw.set_state = track_state
        if self.preview_port:
            self.preview = Preview(self.cam, port=self.preview_port, host=self.preview_host).start()
            hw_set, say = self.hw.set_state, self.voice.say

            def set_state(state, text=""):    # starea porții apare și pe pagina de previzualizare
                self.preview.set_gate(state, text)
                return hw_set(state, text)

            def say_and_show(text):
                self.preview.set_said(text)
                return say(text)

            self.hw.set_state, self.voice.say = set_state, say_and_show
            self.preview.set_gate("IDLE")
            threading.Thread(target=self.coach_loop, name="coach", daemon=True).start()
        try:
            self.qr = QrScanner(self.cam).start()
        except Exception:
            log.exception("Cititorul QR nu a putut porni — poarta merge fără QR")
        if self.face_port:
            global FS
            self.face_service = FS = FaceService(self, port=self.face_port).start()
            fs_set = self.hw.set_state

            def set_state_fs(state, text=""):  # starea porții apare live în site (/intrare)
                self.face_service.gate_event(state, text)
                return fs_set(state, text)

            self.hw.set_state = set_state_fs
        if sys.stdin.isatty():
            threading.Thread(target=self.stdin_loop, daemon=True).start()
        print(f"FacePass pornit (declanșare: {self.trigger}, prag apropiere {settings.approach_distance_mm} mm, "
              f"MCU: {'online' if self.hw.online else 'SIMULAT'}). Comenzi: 'nfc <nume>', Enter, q",
              flush=True)
        try:
            while self.running and self.wait_approach():
                if not self.cam_owner.acquire(blocking=False):
                    continue                                  # camera e luată de chioșc/plată
                try:
                    log.info("— Persoană detectată, pornesc interacțiunea —")
                    try:
                        self.session()
                    except Exception:
                        log.exception("Eroare în interacțiune")
                        self.hw.set_state(hwio.STATE_ERROR, "Eroare sistem")
                    # pauza de după rezultat: după eșec se poate reîncerca repede; după acces/fraudă așteptăm
                    # să plece persoana (altfel aceeași persoană ar ridica bariera de două ori)
                    if self.last_state == hwio.STATE_SUCCESS:
                        self.leave_watch = True        # a intrat: tăcere până pleacă din cadru (camera rămâne liberă)
                    pause = {hwio.STATE_SUCCESS: 1.5, hwio.STATE_FRAUD: 1.5}.get(self.last_state, 1.5)
                    self.last_end, self.last_outcome = time.time(), self.last_state   # înainte de IDLE
                    self.wait_leave(timeout=pause)
                    self.hw.set_state(hwio.STATE_IDLE)
                finally:
                    self.cam_owner.release()
        finally:
            if self.face_service:
                self.face_service.stop()
            if self.preview:
                self.preview.stop()
            self.cam.close()
            self.voice.close()
            self.fb.stop()
            self.hw.set_state(hwio.STATE_IDLE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--trigger", choices=["camera", "manual"], default="camera")
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--preview-port", type=int, default=8080, help="pagina live cu camera (0 = dezactivată)")
    ap.add_argument("--face-port", type=int, default=8000, help="serviciul facial pentru site (0 = dezactivat)")
    ap.add_argument("--preview-host", default="0.0.0.0", help="127.0.0.1 = doar local / prin adb forward")
    ap.add_argument("--keep-faces", action="store_true",
                    help="păstrează fețele înregistrate anterior (implicit se șterg la fiecare pornire)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    if not os.path.exists(SFACE_PATH):
        sys.exit(f"Lipsește modelul SFace: {SFACE_PATH} (rulează scripts/download_models.sh)")
    if not settings.fernet_key:
        sys.exit("Lipsește FERNET_KEY în ~/facepass/.env")
    Gate(args.trigger, args.preview_port, args.preview_host, keep_faces=args.keep_faces, face_port=args.face_port).run()


if __name__ == "__main__":
    main()
