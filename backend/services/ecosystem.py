"""Ecosistemul FacePass (aplicație + site + poartă, în aceeași rețea Wi-Fi).

Date proprii, într-o bază separată (``ecosystem.db``), ca `facepass.db` să rămână neschimbată:
  * bilete din aplicație (tip, metodă de acces QR/brățară, extra-uri, token secret al aplicației)
  * portofel (sold demonstrativ) și tranzacții (alimentări, cumpărături la bar/chioșc)
  * ultimul punct atins de fiecare participant (poartă, chioșc, bar, afară) — pentru hartă
Fețele rămân doar în `facepass.db` (criptate); pozele de buletin se salvează criptat pe placă și nu pleacă
nicăieri (nici în Firebase).
"""
from __future__ import annotations

import base64
import json
import logging
import secrets
import sqlite3
import threading
import time
from pathlib import Path

import cv2
import numpy as np

from backend.db import FaceStatus, Participant, SessionLocal, audit, utcnow
from backend.services.crypto import decrypt_embedding, encrypt_embedding, fernet
from backend.services.qr_reader import make_payload

log = logging.getLogger("facepass.eco")

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "ecosystem.db"
ID_DIR = ROOT / "data" / "id_photos"

TICKETS = [
    {"id": "day", "name": "O zi", "detail": "Sâmbătă · acces o zi", "price": 149},
    {"id": "weekend", "name": "Weekend", "detail": "Vineri – duminică", "price": 349},
    {"id": "vip", "name": "VIP Weekend", "detail": "Zonă VIP, intrare separată", "price": 599},
]
EXTRAS = [
    {"id": "credit50", "name": "Credit bar 50 lei", "detail": "Se adaugă în portofel", "price": 50, "credit": 50},
    {"id": "parking", "name": "Parcare", "detail": "Tot festivalul", "price": 30},
    {"id": "tshirt", "name": "Tricou festival", "detail": "Ridici de la chioșc", "price": 79},
    {"id": "camping", "name": "Loc de cort", "detail": "Zona camping", "price": 120},
]
PRODUCTS = [
    {"id": "beer", "name": "Bere artizanală", "detail": "400 ml", "price": 15},
    {"id": "water", "name": "Apă plată", "detail": "500 ml", "price": 8},
    {"id": "lemonade", "name": "Limonadă", "detail": "400 ml", "price": 14},
    {"id": "burger", "name": "Burger", "detail": "cu cartofi", "price": 38},
    {"id": "tshirt", "name": "Tricou festival", "detail": "DAY & NIGHT", "price": 60},
]
ZONES = {
    "poarta": "Poarta A", "chiosc": "Chioșc", "bar": "Bar", "scena": "Scena principală", "afara": "În afara festivalului",
}
PURPOSE_ZONE = {"kiosk": "chiosc", "payment": "bar"}
SCENE_AFTER_S = 10 * 60   # înăuntru, dar fără activitate de 10 min → estimat „la scenă”

SCHEMA = """
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, participant_id INTEGER UNIQUE, token TEXT UNIQUE, name TEXT, email TEXT,
  type TEXT, method TEXT, extras TEXT, price INTEGER, selfie INTEGER DEFAULT 0, id_photo INTEGER DEFAULT 0,
  created REAL);
CREATE TABLE IF NOT EXISTS wallet (participant_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tx (
  id INTEGER PRIMARY KEY, participant_id INTEGER, amount INTEGER, kind TEXT, items TEXT, station TEXT, ts REAL);
CREATE TABLE IF NOT EXISTS seen (participant_id INTEGER PRIMARY KEY, zone TEXT, ts REAL, how TEXT);
CREATE TABLE IF NOT EXISTS visits (participant_id INTEGER PRIMARY KEY, first_in REAL, last_in REAL, entries INTEGER);
"""


class EcoError(Exception):
    pass


def uid_of(p: Participant) -> str:
    return p.firebase_uid or f"local-{p.id}"


def participant_by_uid(s, uid: str) -> Participant | None:
    if uid.startswith("local-") and uid[6:].isdigit():
        return s.get(Participant, int(uid[6:]))
    return s.query(Participant).filter(Participant.firebase_uid == uid).first()


class EcoStore:
    def __init__(self, gate=None, det=None, rec=None):
        self.gate, self.det, self.rec = gate, det, rec
        self._lock = threading.Lock()
        self.db = sqlite3.connect(DB_PATH, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.db.commit()
        ID_DIR.mkdir(parents=True, exist_ok=True)

    # ------------------------------------------------------------ utilitare
    def _q(self, sql: str, args=(), one=False):
        with self._lock:
            cur = self.db.execute(sql, args)
            rows = cur.fetchall()
        return (rows[0] if rows else None) if one else rows

    def _x(self, sql: str, args=()):
        with self._lock:
            cur = self.db.execute(sql, args)
            self.db.commit()
            return cur.lastrowid

    @property
    def fb(self):
        return getattr(self.gate, "fb", None)

    def _mirror(self, collection: str, doc: str, fields: dict):
        """Copie în Firebase (fără fețe/poze): bilete, solduri, prezență."""
        fb = self.fb
        if fb is not None and hasattr(fb, "mirror"):
            fb.mirror(collection, doc, fields)

    # ------------------------------------------------------------ prezență / hartă
    def seen(self, pid: int | None, zone: str, how: str = ""):
        if not pid or zone not in ZONES:
            return
        now = time.time()
        self._x("INSERT INTO seen(participant_id, zone, ts, how) VALUES(?,?,?,?) "
                "ON CONFLICT(participant_id) DO UPDATE SET zone=excluded.zone, ts=excluded.ts, how=excluded.how",
                (pid, zone, now, how))
        if zone == "poarta" and how == "entry":
            self._x("INSERT INTO visits(participant_id, first_in, last_in, entries) VALUES(?,?,?,1) "
                    "ON CONFLICT(participant_id) DO UPDATE SET last_in=excluded.last_in, entries=entries+1",
                    (pid, now, now))
        self._mirror("eco_presence", str(pid), {"zone": zone, "zone_name": ZONES[zone], "how": how})

    def on_gate_decision(self, event: str, pid: int | None, granted: bool):
        if pid is None:
            return
        if event == "EXIT":
            self.seen(pid, "afara", "exit")
        elif granted:
            self.seen(pid, "poarta", "entry")
        else:
            self.seen(pid, "poarta", "refused")

    def people(self) -> list[dict]:
        seen = {r["participant_id"]: dict(r) for r in self._q("SELECT * FROM seen")}
        visits = {r["participant_id"]: dict(r) for r in self._q("SELECT * FROM visits")}
        tickets = {r["participant_id"]: dict(r) for r in self._q("SELECT * FROM tickets")}
        wallets = {r["participant_id"]: r["balance"] for r in self._q("SELECT * FROM wallet")}
        out = []
        with SessionLocal() as s:
            for p in s.query(Participant).order_by(Participant.full_name):
                sn, v, t = seen.get(p.id), visits.get(p.id), tickets.get(p.id)
                zone = sn["zone"] if sn else None
                if p.inside and (zone is None or zone == "afara"):
                    zone = "poarta"
                if not p.inside and zone not in (None, "afara"):
                    zone = "afara" if v else None
                estimated = False
                if p.inside and sn and zone in ("poarta", "chiosc", "bar") and time.time() - sn["ts"] > SCENE_AFTER_S:
                    zone, estimated = "scena", True     # niciun punct atins de ceva vreme: probabil la scenă
                out.append({
                    "pid": p.id, "uid": uid_of(p), "name": p.full_name, "inside": p.inside,
                    "zone": zone, "zone_name": ZONES.get(zone or "", None), "zone_estimated": estimated, "seen_ts": sn["ts"] if sn else None,
                    "first_in": v["first_in"] if v else None, "last_in": v["last_in"] if v else None,
                    "entries": v["entries"] if v else 0, "ticket": t["type"] if t else None,
                    "method": t["method"] if t else ("nfc" if p.nfc_uid else None),
                    "card": p.nfc_uid, "blocked": p.bracelet_status == "BLOCKED",
                    "has_face": p.face_status == FaceStatus.ENROLLED and p.face_template is not None,
                    "balance": wallets.get(p.id, 0), "app": t is not None,
                })
        return out

    def stats(self) -> dict:
        ppl = self.people()
        zones = {z: 0 for z in ZONES}
        for p in ppl:
            if p["inside"] and p["zone"] in zones:
                zones[p["zone"]] += 1
        sales = self._q("SELECT COALESCE(SUM(-amount),0) AS v, COUNT(*) AS n FROM tx WHERE kind='purchase'", one=True)
        return {"inside": sum(p["inside"] for p in ppl), "came": sum(1 for p in ppl if p["entries"]),
                "registered": len(ppl), "app_tickets": sum(p["app"] for p in ppl), "zones": zones,
                "zone_names": ZONES, "sales_total": sales["v"], "sales_count": sales["n"]}

    # ------------------------------------------------------------ portofel
    def balance(self, pid: int) -> int:
        r = self._q("SELECT balance FROM wallet WHERE participant_id=?", (pid,), one=True)
        return r["balance"] if r else 0

    def _add(self, pid: int, amount: int, kind: str, items=None, station: str = "") -> int:
        with self._lock:
            cur = self.db.execute("SELECT balance FROM wallet WHERE participant_id=?", (pid,)).fetchone()
            bal = (cur["balance"] if cur else 0) + amount
            if bal < 0:
                raise EcoError("Sold insuficient")
            self.db.execute("INSERT INTO wallet(participant_id, balance) VALUES(?,?) "
                            "ON CONFLICT(participant_id) DO UPDATE SET balance=excluded.balance", (pid, bal))
            self.db.execute("INSERT INTO tx(participant_id, amount, kind, items, station, ts) VALUES(?,?,?,?,?,?)",
                            (pid, amount, kind, json.dumps(items or [], ensure_ascii=False), station, time.time()))
            self.db.commit()
        self._mirror("eco_wallets", str(pid), {"balance": bal})
        return bal

    def topup(self, uid: str, amount: int, station: str = "app") -> dict:
        amount = int(amount)
        if not 1 <= amount <= 1000:
            raise EcoError("Suma trebuie să fie între 1 și 1000 lei")
        with SessionLocal() as s:
            p = participant_by_uid(s, uid)
            if p is None:
                raise EcoError("Participant negăsit")
            pid = p.id
        return {"ok": True, "balance": self._add(pid, amount, "topup", station=station)}

    def charge(self, uid: str, items: list, station: str) -> dict:
        prices = {x["id"]: x for x in PRODUCTS}
        lines, total = [], 0
        for it in items or []:
            prod = prices.get(str(it.get("id")))
            qty = int(it.get("qty", 0))
            if prod is None or not 0 < qty <= 20:
                raise EcoError("Produs invalid")
            lines.append({"id": prod["id"], "name": prod["name"], "qty": qty, "price": prod["price"]})
            total += qty * prod["price"]
        if total <= 0:
            raise EcoError("Coșul e gol")
        with SessionLocal() as s:
            p = participant_by_uid(s, uid)
            if p is None:
                raise EcoError("Participant negăsit")
            pid, name = p.id, p.full_name
        bal = self._add(pid, -total, "purchase", lines, station)
        self.seen(pid, "chiosc" if station.startswith("chiosc") else "bar", "purchase")
        log.info("Plată %s: %d lei la %s (sold %d)", name, total, station, bal)
        return {"ok": True, "total": total, "balance": bal, "name": name}

    def account(self, uid: str) -> dict:
        with SessionLocal() as s:
            p = participant_by_uid(s, uid)
            if p is None:
                raise EcoError("Participant negăsit")
            pid = p.id
        me = next((x for x in self.people() if x["pid"] == pid), None) or {}
        txs = [{**dict(r), "items": json.loads(r["items"] or "[]")} for r in
               self._q("SELECT * FROM tx WHERE participant_id=? ORDER BY ts DESC LIMIT 30", (pid,))]
        return {**me, "transactions": txs}

    # ------------------------------------------------------------ bilete din aplicație
    def catalog(self) -> dict:
        return {"tickets": TICKETS, "extras": EXTRAS, "products": PRODUCTS, "zones": ZONES,
                "festival": {"name": "DAY & NIGHT Festival", "dates": "12 – 14 decembrie 2026", "place": "Cluj-Napoca"}}

    def buy_ticket(self, body: dict) -> dict:
        name = " ".join(str(body.get("name", "")).split())[:120]
        if len(name) < 3 or " " not in name:
            raise EcoError("Scrie numele complet (prenume și nume)")
        ttype = next((t for t in TICKETS if t["id"] == body.get("type")), None)
        if ttype is None:
            raise EcoError("Alege tipul de bilet")
        method = body.get("method")
        if method not in ("qr", "nfc"):
            raise EcoError("Alege cum intri: cod QR sau brățară NFC")
        if not body.get("consent"):
            raise EcoError("Trebuie să accepți termenii (fața se folosește doar la intrare și se șterge la final)")
        extras = [e for e in EXTRAS if e["id"] in set(body.get("extras") or [])]
        price = ttype["price"] + sum(e["price"] for e in extras)
        credit = sum(e.get("credit", 0) for e in extras)
        email = str(body.get("email", ""))[:120]
        token = secrets.token_urlsafe(24)
        with SessionLocal() as s:
            # aceeași persoană = un singur participant: dacă există deja (ex. are card NFC / față de la poartă)
            # și nu are încă bilet din aplicație, biletul se leagă de ea (cardul, fața și blocarea rămân ale ei)
            claimed = {r["participant_id"] for r in self._q("SELECT participant_id FROM tickets")}
            p = next((x for x in s.query(Participant).filter(Participant.full_name.ilike(name)).order_by(Participant.id)
                      if x.id not in claimed and x.ticket_valid), None)
            if p is not None:
                code = p.ticket_code
                if not code:
                    code = p.ticket_code = "FP-APP-" + secrets.token_hex(3).upper()
                p.face_consent = True
                s.commit()
                log.info("Bilet din aplicație legat de participantul existent #%d %s", p.id, p.full_name)
            else:
                while True:
                    code = "FP-APP-" + secrets.token_hex(3).upper()
                    if not s.query(Participant).filter(Participant.ticket_code == code).first():
                        break
                p = Participant(full_name=name, ticket_code=code, ticket_valid=True, face_consent=True)
                s.add(p)
                s.commit()
            pid = p.id
            audit(s, "APP_TICKET", method="APP", claimed_name=name, participant_id=pid,
                  details={"type": ttype["id"], "method": method, "extras": [e["id"] for e in extras]})
        self._x("INSERT INTO tickets(participant_id, token, name, email, type, method, extras, price, created) "
                "VALUES(?,?,?,?,?,?,?,?,?)", (pid, token, name, email, ttype["id"], method,
                                              json.dumps([e["id"] for e in extras]), price, time.time()))
        self._x("INSERT OR IGNORE INTO wallet(participant_id, balance) VALUES(?, 0)", (pid,))
        if credit:
            self._add(pid, credit, "topup", [{"name": "Credit inclus în bilet", "qty": 1, "price": credit}], "app")
        self._mirror("eco_tickets", str(pid), {"name": name, "ticket_code": code, "type": ttype["id"],
                                               "method": method, "extras": [e["id"] for e in extras],
                                               "price": price, "source": "app"})
        log.info("Bilet din aplicație: %s · %s · %s · %d lei", name, ttype["name"], method, price)
        return {"ok": True, "token": token, **self.me(token)}

    def _ticket(self, token: str):
        if not token or len(token) < 20:
            raise EcoError("Bilet negăsit")
        t = self._q("SELECT * FROM tickets WHERE token=?", (token,), one=True)
        if t is None:
            raise EcoError("Bilet negăsit")
        return t

    def me(self, token: str) -> dict:
        t = self._ticket(token)
        pid = t["participant_id"]
        with SessionLocal() as s:
            p = s.get(Participant, pid)
            if p is None:
                raise EcoError("Bilet anulat")
            code, inside, blocked, card = p.ticket_code, p.inside, p.bracelet_status == "BLOCKED", p.nfc_uid
            has_face = p.face_status == FaceStatus.ENROLLED and p.face_template is not None
            uid = uid_of(p)
        ready = t["method"] == "nfc" or (t["selfie"] and t["id_photo"])
        sn = self._q("SELECT * FROM seen WHERE participant_id=?", (pid,), one=True)
        txs = [{**dict(r), "items": json.loads(r["items"] or "[]")} for r in
               self._q("SELECT * FROM tx WHERE participant_id=? ORDER BY ts DESC LIMIT 30", (pid,))]
        ttype = next((x for x in TICKETS if x["id"] == t["type"]), TICKETS[0])
        return {
            "uid": uid, "name": t["name"], "email": t["email"], "ticket_code": code, "type": ttype,
            "method": t["method"], "extras": [e for e in EXTRAS if e["id"] in json.loads(t["extras"] or "[]")],
            "price": t["price"], "selfie": bool(t["selfie"]), "id_photo": bool(t["id_photo"]), "ready": bool(ready),
            # fiecare bilet are cod QR semnat (camera 3D îl recunoaște); la biletele „QR” apare după selfie + buletin
            "qr": make_payload(code) if (t["method"] == "nfc" or ready) else None,
            "inside": inside, "blocked": blocked, "card": card, "has_face": has_face,
            "zone": sn["zone"] if sn else None, "zone_name": ZONES.get(sn["zone"]) if sn else None,
            "balance": self.balance(pid), "transactions": txs,
        }

    @staticmethod
    def _decode_image(b64: str) -> np.ndarray:
        if "," in b64[:80]:
            b64 = b64.split(",", 1)[1]
        try:
            raw = base64.b64decode(b64, validate=False)
        except ValueError:
            raise EcoError("Imagine invalidă")
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise EcoError("Imagine invalidă")
        h, w = img.shape[:2]
        k = 1280 / max(h, w)
        if k < 1:
            img = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
        return img

    def selfie(self, token: str, image_b64: str) -> dict:
        """Pasul 1 (doar QR): selfie-ul devine fața de referință; la poartă, QR + aceeași față → acces."""
        t = self._ticket(token)
        if t["method"] != "qr":
            raise EcoError("La brățara NFC fața se înregistrează la poartă, nu în aplicație")
        img = self._decode_image(image_b64)
        faces = self.det.detect(img)
        if len(faces) == 0:
            raise EcoError("Nu se vede nicio față. Fă poza din față, cu lumină bună.")
        if len(faces) > 1 and faces[1][14] > 0.85:
            raise EcoError("În poză sunt mai multe fețe. Fă un selfie doar cu tine.")
        face = faces[0]
        if face[2] < 80:
            raise EcoError("Fața e prea mică în poză. Apropie telefonul.")
        emb = self.rec.embed(img, face)
        with SessionLocal() as s:
            p = s.get(Participant, t["participant_id"])
            if p.face_status == FaceStatus.ENROLLED and p.face_template is not None:
                # fața e deja înregistrată la poartă (cu cardul): selfie-ul trebuie să fie aceeași persoană,
                # iar șablonul bun de la camera 3D rămâne cel folosit la intrare
                sim = float(np.dot(emb / (np.linalg.norm(emb) + 1e-9), decrypt_embedding(p.face_template)))
                if sim < 0.30:
                    raise EcoError("Selfie-ul nu seamănă cu fața înregistrată la poartă. Încearcă din nou, din față.")
                audit(s, "APP_SELFIE_MATCHED", method="APP", claimed_name=p.full_name, participant_id=p.id,
                      similarity=sim)
                self._x("UPDATE tickets SET selfie=1 WHERE id=?", (t["id"],))
                return {"ok": True, **self.me(token)}
            p.face_template = encrypt_embedding(emb)
            p.face_status = FaceStatus.ENROLLED
            p.face_enrolled_at = utcnow()
            p.face_consent = True
            s.commit()
            audit(s, "APP_SELFIE", method="APP", claimed_name=p.full_name, participant_id=p.id)
        self._x("UPDATE tickets SET selfie=1 WHERE id=?", (t["id"],))
        if self.gate is not None and hasattr(self.gate, "need_card"):
            self.gate.need_card.discard(t["participant_id"])
        log.info("Selfie din aplicație salvat pentru %s", t["name"])
        return {"ok": True, **self.me(token)}

    def id_photo(self, token: str, image_b64: str) -> dict:
        """Pasul 2 (doar QR): poza buletinului se păstrează criptat pe placă (verificare manuală)."""
        t = self._ticket(token)
        if t["method"] != "qr":
            raise EcoError("Pentru brățara NFC nu e nevoie de buletin în aplicație")
        img = self._decode_image(image_b64)
        ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok:
            raise EcoError("Imagine invalidă")
        (ID_DIR / f"{t['participant_id']}.bin").write_bytes(fernet().encrypt(jpg.tobytes()))
        self._x("UPDATE tickets SET id_photo=1 WHERE id=?", (t["id"],))
        with SessionLocal() as s:
            audit(s, "APP_ID_PHOTO", method="APP", claimed_name=t["name"], participant_id=t["participant_id"])
        log.info("Poza buletinului salvată criptat pentru %s", t["name"])
        return {"ok": True, **self.me(token)}

    def set_blocked(self, token: str, blocked: bool) -> dict:
        t = self._ticket(token)
        with SessionLocal() as s:
            p = s.get(Participant, t["participant_id"])
            p.bracelet_status = "BLOCKED" if blocked else ("ACTIVE" if p.nfc_uid else "NONE")
            s.commit()
            audit(s, "APP_BLOCK" if blocked else "APP_UNBLOCK", method="APP", claimed_name=p.full_name,
                  participant_id=p.id)
        log.info("%s din aplicație: %s", "Blocare" if blocked else "Deblocare", t["name"])
        return {"ok": True, **self.me(token)}

    def app_topup(self, token: str, amount: int) -> dict:
        t = self._ticket(token)
        amount = int(amount)
        if not 1 <= amount <= 500:
            raise EcoError("Suma trebuie să fie între 1 și 500 lei")
        self._add(t["participant_id"], amount, "topup", station="app")
        return {"ok": True, **self.me(token)}

    def app_order(self, token: str, items: list) -> dict:
        """Comandă din aplicație, plătită din portofel; se ridică de la bar cu codul primit."""
        t = self._ticket(token)
        prices = {x["id"]: x for x in PRODUCTS}
        lines, total = [], 0
        for it in items or []:
            prod = prices.get(str(it.get("id")))
            qty = int(it.get("qty", 0))
            if prod is None or not 0 < qty <= 20:
                raise EcoError("Produs invalid")
            lines.append({"id": prod["id"], "name": prod["name"], "qty": qty, "price": prod["price"]})
            total += qty * prod["price"]
        if total <= 0:
            raise EcoError("Coșul e gol")
        code = f"{secrets.randbelow(9000) + 1000}"
        bal = self._add(t["participant_id"], -total, "purchase", lines, f"app · ridicare {code}")
        log.info("Comandă din aplicație %s: %d lei, cod %s (sold %d)", t["name"], total, code, bal)
        return {"ok": True, "pickup": code, "total": total, **self.me(token)}

    def app_map(self, token: str) -> dict:
        t = self._ticket(token)
        st = self.stats()
        me = self._q("SELECT zone FROM seen WHERE participant_id=?", (t["participant_id"],), one=True)
        return {"zones": st["zones"], "zone_names": ZONES, "inside": st["inside"], "me": me["zone"] if me else None}
