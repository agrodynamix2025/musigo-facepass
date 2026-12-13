#!/usr/bin/env python3
"""Creează tabelele și lista de invitați: „Jianu Ioan” + 10 nume românești fictive.

Toți pornesc fără șablon facial (face_status = NOT_ENROLLED). Rulare idempotentă:
  ~/facepass/venv/bin/python ~/facepass/scripts/seed_data.py [--reset]
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from backend.db import Base, FaceStatus, Participant, SessionLocal, engine, find_participant, init_db  # noqa: E402

GUESTS = [
    # (nume complet, are tag NFC asociat?)
    ("Jianu Ioan", True),        # tag-ul lui are scris NDEF Text „Jianu Ioan”; UID-ul se învață la prima scanare
    ("Popescu Maria", True),
    ("Ionescu Andrei", False),
    ("Dumitrescu Elena", True),
    ("Stan Mihai", False),
    ("Constantin Ana", False),
    ("Georgescu Radu", True),
    ("Marin Ioana", False),
    ("Tudor Alexandru", False),
    ("Munteanu Cristina", True),
    ("Stoica Vlad", False),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true", help="șterge și recreează toate tabelele")
    args = ap.parse_args()
    if args.reset:
        Base.metadata.drop_all(engine)
    init_db()
    added = 0
    with SessionLocal() as s:
        for i, (name, has_nfc) in enumerate(GUESTS, start=1):
            if find_participant(s, name):
                continue
            s.add(Participant(full_name=name, ticket_code=f"FP-2026-{i:04d}", ticket_valid=True,
                              nfc_text=name if has_nfc else None, face_status=FaceStatus.NOT_ENROLLED))
            added += 1
        s.commit()
        rows = s.query(Participant).order_by(Participant.id).all()
    print(f"Adăugați acum: {added}. Total participanți: {len(rows)}")
    for p in rows:
        print(f"  #{p.id:<2} {p.full_name:<20} bilet {p.ticket_code}  "
              f"NFC: {'da' if p.nfc_text else '—':<3} față: {p.face_status.value}")


if __name__ == "__main__":
    main()
