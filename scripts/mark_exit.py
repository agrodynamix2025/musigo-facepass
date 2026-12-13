#!/usr/bin/env python3
"""Înregistrează IEȘIREA unui participant (anti-passback: fără ieșire nu poate intra din nou).

Poarta fizică e doar de intrare; până există o poartă de ieșire, ieșirea se marchează de aici:
  ~/facepass/venv/bin/python ~/facepass/scripts/mark_exit.py "Jianu Ioan"
  ~/facepass/venv/bin/python ~/facepass/scripts/mark_exit.py --all        # toți cei aflați înăuntru
Scrie local (SQLite) și, dacă participantul are cont pe site, în Firebase (istoric „ieșire” + inside=false).
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from rapidfuzz import fuzz, process  # noqa: E402
from rapidfuzz.utils import default_process  # noqa: E402

from backend.db import Outbox, Participant, SessionLocal, audit, init_db  # noqa: E402
from backend.services.firebase_bridge import FirebaseBridge  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("name", nargs="?", help="numele participantului")
    ap.add_argument("--all", action="store_true", help="toți participanții aflați înăuntru")
    ap.add_argument("--method", default="NFC", choices=["NFC", "FACE", "QR"])
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if not args.name and not args.all:
        ap.error("dă un nume sau --all")
    init_db()
    fb = FirebaseBridge()
    fb.start()
    with SessionLocal() as s:
        if args.all:
            people = s.query(Participant).filter(Participant.inside.is_(True)).all()
        else:
            names = [n for (n,) in s.query(Participant.full_name).all()]
            best = process.extractOne(args.name, names, scorer=fuzz.token_set_ratio, processor=default_process)
            if not best or best[1] < 90:
                sys.exit(f"Nu găsesc participantul „{args.name}”")
            people = s.query(Participant).filter(Participant.full_name == best[0]).all()
        if not people:
            print("Nimeni nu e înăuntru.")
        for p in people:
            p.inside = False
            s.commit()
            audit(s, "EXIT", method=args.method, claimed_name=p.full_name, participant_id=p.id)
            fb.entry(p, args.method, direction="out")
            print(f"Ieșire înregistrată: {p.full_name}" + ("" if p.firebase_uid else " (doar local, fără cont pe site)"))
    if fb.enabled:                                   # așteaptă trimiterea în Firebase (max 20 s)
        for _ in range(40):
            with SessionLocal() as s:
                if s.query(Outbox).count() == 0:
                    break
            time.sleep(0.5)
        with SessionLocal() as s:
            left = s.query(Outbox).count()
        print("Sincronizat cu Firebase." if left == 0 else f"În coadă pentru Firebase: {left} (se trimit la pornirea porții).")
        fb.stop()


if __name__ == "__main__":
    main()
