#!/usr/bin/env python3
"""Self-test al porții cu intrări simulate (fără card real și fără microfon).

  1) card simulat „Gigel Frone” (nu e pe listă)       -> NOT_FOUND + LED roșu
  2) răspuns vocal simulat „Mă numesc Ioan Jianu”    -> înrolare față (camera reală, liveness 3D)
     (opțional --verify: încă o sesiune pentru același nume -> verificare identitate)
Vorbește pe difuzorul HAT. Afișează la final intrările noi din audit_logs.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from backend.db import AuditLog, SessionLocal, init_db  # noqa: E402
from gate_interactive import Gate  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--only-notfound", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    init_db()
    with SessionLocal() as s:
        last_id = s.query(AuditLog.id).order_by(AuditLog.id.desc()).limit(1).scalar() or 0

    g = Gate("manual")
    g.voice.speaker.start()
    g.cam.open()
    try:
        print("\n=== 1) card simulat cu un nume care nu e pe listă ===")
        g.nfc.simulate("Gigel Frone")
        g.session()
        if not args.only_notfound:
            print("\n=== 2) răspuns vocal simulat: „Mă numesc Ioan Jianu” ===")
            g.events.put(("voice", "Mă numesc Ioan Jianu"))
            g.session()
            if args.verify:
                print("\n=== 3) aceeași persoană revine (card simulat „Jianu Ioan”) ===")
                g.nfc.simulate("Jianu Ioan")
                g.session()
    finally:
        g.cam.close()
        g.voice.close()
        g.hw.set_state("STATE_IDLE")

    with SessionLocal() as s:
        rows = s.query(AuditLog).filter(AuditLog.id > last_id).order_by(AuditLog.id).all()
        print("\n=== audit_logs (noi) ===")
        for r in rows:
            sim = f" sim={r.similarity:.3f}" if r.similarity is not None else ""
            dom = (r.details or {}).get("liveness", {}).get("dominant", "") if r.details else ""
            print(f"  #{r.id} {r.event:<22} {r.method or '':<6} {r.claimed_name or ''}{sim} {dom}")


if __name__ == "__main__":
    main()
