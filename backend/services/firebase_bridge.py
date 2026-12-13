"""Puntea dintre poartă (SQLite local) și site (Firebase / Firestore, proiectul hackstage-b846e).

Firestore -> SQLite (ascultare live, `on_snapshot`):
  participants/{uid}: nume, bilet, acord facial, brățară, `inside`. Retragerea acordului șterge imediat
  șablonul facial local. Contul se leagă de un participant local existent după UID-ul cardului sau după nume.

Poartă -> Firestore (coadă locală `outbox`, trimisă când există internet):
  - intrare permisă: participants/{uid}/entries + `inside = true` (anti-passback);
  - fața înregistrată / ștearsă: participants/{uid}.face_status + face_templates/{uid}.status;
  - toate evenimentele porții: colecția `audit_logs` (doar server; browserul n-are acces).

Vectorii feței NU pleacă niciodată de pe dispozitiv. Fără cheia service account, poarta rulează doar local.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from datetime import datetime, timezone

from rapidfuzz import fuzz

from backend.config import settings
from backend.db import FaceStatus, Outbox, Participant, SessionLocal, audit

log = logging.getLogger("facepass.firebase")

HEX_UID = re.compile(r"^[0-9A-F]{8,20}$")          # UID real de card (RC522), ex. 537CDF26
METHOD = {"FACE": "face", "NFC": "nfc", "QR": "qr"}


class FirebaseBridge:
    def __init__(self):
        self.db = None
        self._watch = None
        self._stop = threading.Event()
        self._wake = threading.Event()
        self.ready = threading.Event()          # primul snapshot primit
        self._remote_consent: dict[str, bool] = {}   # ultimul face_consent văzut în Firebase, pe cont

    # ------------------------------------------------------------ pornire / oprire
    @property
    def enabled(self) -> bool:
        return self.db is not None

    def start(self) -> "FirebaseBridge":
        path = settings.firebase_credentials
        if not path:
            log.info("Firebase dezactivat (lipsește GOOGLE_APPLICATION_CREDENTIALS) — poarta rulează doar local")
            return self
        try:
            import firebase_admin
            from firebase_admin import credentials, firestore
            app = firebase_admin.initialize_app(credentials.Certificate(path)) if not firebase_admin._apps \
                else firebase_admin.get_app()
            self.db = firestore.client(app)
        except Exception as e:
            log.error("Firebase indisponibil (%s) — poarta rulează doar local", e)
            self.db = None
            return self
        self._watch = self.db.collection("participants").on_snapshot(self._on_snapshot)
        threading.Thread(target=self._outbox_loop, name="firebase-outbox", daemon=True).start()
        log.info("Firebase pornit: ascult participants, trimit evenimentele porții")
        return self

    def stop(self):
        self._stop.set()
        self._wake.set()
        if self._watch:
            try:
                self._watch.unsubscribe()
            except Exception:
                pass

    # ------------------------------------------------------------ Firestore -> SQLite
    def _on_snapshot(self, docs, changes, read_time):
        try:
            for ch in changes:
                if ch.type.name == "REMOVED":
                    self._removed(ch.document.id)
                else:
                    self._upsert(ch.document.id, ch.document.to_dict() or {})
        except Exception:
            log.exception("Eroare la sincronizarea participanților din Firebase")
        if not self.ready.is_set():
            self.ready.set()
            log.info("Firebase: %d participanți sincronizați", len(docs))

    def _pending_inside(self, s, uid: str) -> bool:
        """Există o scriere `inside` încă netrimisă? Atunci valoarea locală e mai nouă decât cea din Firebase."""
        for o in s.query(Outbox).filter(Outbox.kind == "update").all():
            if o.payload.get("uid") == uid and "inside" in o.payload.get("fields", {}):
                return True
        return False

    def _link_local(self, s, uid: str, d: dict) -> Participant | None:
        """Cont Firebase nou: îl legăm de un participant local fără cont (după UID-ul cardului sau nume)."""
        nfc = d.get("nfc_uid")
        if nfc and HEX_UID.match(nfc):
            p = s.query(Participant).filter(Participant.nfc_uid == nfc, Participant.firebase_uid.is_(None)).first()
            if p:
                return p
        name = (d.get("name") or "").strip()
        if not name:
            return None
        best, best_score = None, 0.0
        for p in s.query(Participant).filter(Participant.firebase_uid.is_(None)).all():
            sc = fuzz.token_set_ratio(name.lower(), p.full_name.lower())
            # ambele nume trebuie să aibă aceleași cuvinte (ordinea nu contează): „Ioan Jianu” = „Jianu Ioan”
            if sc >= 95 and len(name.split()) == len(p.full_name.split()) and sc > best_score:
                best, best_score = p, sc
        return best

    def _upsert(self, uid: str, d: dict):
        with SessionLocal() as s:
            p = s.query(Participant).filter(Participant.firebase_uid == uid).first()
            created = False
            if p is None:
                p = self._link_local(s, uid, d)
                if p is not None:
                    log.info("Cont Firebase %s legat de participantul local #%d %s", uid[:8], p.id, p.full_name)
                else:
                    p = Participant(full_name=(d.get("name") or "Participant")[:120],
                                    ticket_code=self._free_ticket_code(s, d.get("ticket_code"), uid))
                    s.add(p)
                    created = True
                p.firebase_uid = uid
            p.full_name = (d.get("name") or p.full_name)[:120]
            tc = d.get("ticket_code")
            if tc and tc != p.ticket_code and not s.query(Participant).filter(
                    Participant.ticket_code == tc, Participant.id != (p.id or -1)).first():
                p.ticket_code = tc
            p.ticket_valid = d.get("ticket_status", "VALID") == "VALID"
            p.bracelet_status = d.get("bracelet_status") or "NONE"
            p.consent_text_version = d.get("consent_text_version")
            nfc = d.get("nfc_uid")
            if nfc and HEX_UID.match(nfc) and p.nfc_uid != nfc and not s.query(Participant).filter(
                    Participant.nfc_uid == nfc, Participant.id != (p.id or -1)).first():
                p.nfc_uid = nfc                     # „NFC-12345” din simularea site-ului e ignorat
            if not self._pending_inside(s, uid):
                p.inside = bool(d.get("inside", False))
            consent = bool(d.get("face_consent", False))
            before = self._remote_consent.get(uid, p.face_consent)
            self._remote_consent[uid] = consent
            withdrawn = before and not consent        # retras în aplicație (true → false)
            p.face_consent = consent
            if withdrawn and (p.face_template is not None or p.face_status == FaceStatus.ENROLLED):
                p.face_template = None              # retragerea acordului: șablonul se șterge imediat
                p.face_status = FaceStatus.NOT_ENROLLED
                p.face_enrolled_at = None
                s.commit()
                audit(s, "FACE_CONSENT_WITHDRAWN", method="SYSTEM", claimed_name=p.full_name, participant_id=p.id,
                      details={"firebase_uid": uid, "template_deleted": True})
                log.info("🧹 %s și-a retras acordul: șablonul facial a fost șters", p.full_name)
                self.face_status(p, enrolled=False)
            s.commit()
            if created:
                log.info("Participant nou din Firebase: #%d %s (%s)", p.id, p.full_name, uid[:8])
            # UID real de card învățat local, dar lipsă în Firebase: îl trimitem (după publicarea regulilor)
            if settings.firebase_push_nfc and p.nfc_uid and HEX_UID.match(p.nfc_uid) and nfc != p.nfc_uid:
                self.update(uid, {"nfc_uid": p.nfc_uid})

    def _removed(self, uid: str):
        with SessionLocal() as s:
            p = s.query(Participant).filter(Participant.firebase_uid == uid).first()
            if p:
                p.ticket_valid = False              # cont șters pe site: nu mai are acces
                p.face_template = None
                p.face_status = FaceStatus.NOT_ENROLLED
                s.commit()
                log.info("Cont Firebase șters: %s nu mai are acces", p.full_name)

    @staticmethod
    def _free_ticket_code(s, code: str | None, uid: str) -> str:
        if code and not s.query(Participant).filter(Participant.ticket_code == code).first():
            return code
        return f"FB-{uid[:12]}"

    # ------------------------------------------------------------ poartă -> Firestore (prin coadă)
    def _enqueue(self, kind: str, payload: dict):
        if not self.enabled:
            return
        with SessionLocal() as s:
            s.add(Outbox(kind=kind, payload=payload))
            s.commit()
        self._wake.set()

    def mirror(self, collection: str, doc_id: str, fields: dict):
        if collection.startswith("eco_"):
            self._enqueue("mirror", {"collection": collection, "id": doc_id, "fields": fields})

    def update(self, uid: str, fields: dict):
        self._enqueue("update", {"uid": uid, "fields": fields})

    def entry(self, p: Participant, method: str, direction: str = "in"):
        """Intrare / ieșire înregistrată: apare live în istoricul din aplicație; `inside` pentru anti-passback."""
        if not p.firebase_uid:
            return
        self._enqueue("entry", {"uid": p.firebase_uid, "gate": settings.gate_name, "direction": direction,
                                "method": METHOD.get(method.split("+")[0], "nfc")})
        self.update(p.firebase_uid, {"inside": direction == "in"})

    def face_status(self, p: Participant, enrolled: bool):
        if not p.firebase_uid:
            return
        self.update(p.firebase_uid, {"face_status": "CONFIRMED" if enrolled else "NOT_ENROLLED"})
        self._enqueue("template", {"uid": p.firebase_uid, "status": "CONFIRMED" if enrolled else "EMPTY"})

    def audit_event(self, event: str, p: Participant | None, method: str | None, similarity=None, details=None,
                    name: str | None = None):
        self._enqueue("audit", {"event": event, "uid": p.firebase_uid if p else None,
                                "name": p.full_name if p else name, "method": method, "similarity": similarity,
                                "gate": settings.gate_name, "details": details,
                                "at": datetime.now(timezone.utc).isoformat()})

    def _send(self, o: Outbox):
        from google.api_core.exceptions import NotFound
        from google.cloud.firestore_v1 import SERVER_TIMESTAMP
        x = o.payload
        if o.kind == "update":
            self.db.collection("participants").document(x["uid"]).update({**x["fields"], "updated_at": SERVER_TIMESTAMP})
        elif o.kind == "entry":
            self.db.collection("participants").document(x["uid"]).collection("entries").add(
                {"gate": x["gate"], "direction": x["direction"], "method": x["method"], "result": "GRANTED",
                 "created_at": SERVER_TIMESTAMP})
        elif o.kind == "template":
            try:          # documentul există doar dacă participantul și-a dat acordul în aplicație
                self.db.collection("face_templates").document(x["uid"]).update(
                    {"status": x["status"], "updated_at": SERVER_TIMESTAMP})
            except NotFound:
                pass
        elif o.kind == "mirror":     # ecosistem: bilete din aplicație, solduri, prezență (fără fețe/poze)
            self.db.collection(x["collection"]).document(x["id"]).set(
                {**x["fields"], "updated_at": SERVER_TIMESTAMP}, merge=True)
        elif o.kind == "audit":
            self.db.collection("audit_logs").add({**x, "created_at": SERVER_TIMESTAMP})

    def _outbox_loop(self):
        backoff = 2.0
        while not self._stop.is_set():
            self._wake.wait(timeout=10)
            self._wake.clear()
            while not self._stop.is_set():
                with SessionLocal() as s:
                    o = s.query(Outbox).order_by(Outbox.id).first()
                    if o is None:
                        break
                    try:
                        self._send(o)
                        s.delete(o)
                        s.commit()
                        backoff = 2.0
                    except Exception as e:
                        o.tries += 1
                        o.last_error = str(e)[:300]
                        s.commit()
                        if "NOT_FOUND" in str(e) or "No document to update" in str(e):
                            log.warning("Firebase: %s pentru un cont inexistent — renunț: %s", o.kind, e)
                            s.delete(o)
                            s.commit()
                            continue
                        log.warning("Firebase indisponibil (%s) — reîncerc în %.0f s; în coadă: %d", e, backoff,
                                    s.query(Outbox).count())
                        time.sleep(backoff)
                        backoff = min(backoff * 2, 60.0)
                        break
