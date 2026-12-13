#!/usr/bin/env python3
"""Șterge TOATE șabloanele faciale la finalul spectacolului (promisiunea făcută vocal la înregistrare).

Rulare manuală:  ~/facepass/venv/bin/python ~/facepass/scripts/purge_biometrics.py --yes
Automat (ex. la 23:30), cu un timer systemd sau crontab:
  30 23 * * *  /home/arduino/facepass/venv/bin/python /home/arduino/facepass/scripts/purge_biometrics.py --yes
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from backend.db import FaceStatus, Participant, SessionLocal, audit, init_db  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--yes", action="store_true", help="confirmă ștergerea")
    args = ap.parse_args()
    init_db()
    with SessionLocal() as s:
        enrolled = s.query(Participant).filter(Participant.face_template.isnot(None)).all()
        if not args.yes:
            print(f"{len(enrolled)} șabloane faciale ar fi șterse. Rulează cu --yes pentru a confirma.")
            return
        for p in enrolled:
            p.face_template = None
            p.face_status = FaceStatus.NOT_ENROLLED
            p.face_enrolled_at = None
        s.commit()
        audit(s, "BIOMETRICS_PURGED", method="SYSTEM", details={"count": len(enrolled)})
    print(f"Șterse {len(enrolled)} șabloane faciale.")


if __name__ == "__main__":
    main()
