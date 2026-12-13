#!/usr/bin/env python3
"""Test headless: Astra S (RGB + Depth înregistrat) + YuNet + liveness 3D.

Rulare:  ~/facepass/venv/bin/python ~/facepass/scripts/face_test.py [--seconds 6]
Ieșire:  verdict LIVE / FRAUD / UNCERTAIN + valorile măsurate (pentru calibrarea pragurilor),
         plus ~/facepass/docs/face_test.jpg (RGB adnotat | depth colorizat).
Opțional: --embed calculează și embedding-ul SFace (dacă models/sface.onnx există).
"""
from __future__ import annotations

import argparse
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from backend.services import liveness  # noqa: E402
from backend.services.astra_camera import AstraCamera  # noqa: E402
from backend.services.face_engine import SFACE_PATH, YuNetDetector, largest_face  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "face_test.jpg")


def colorize(depth):
    d = np.clip(depth, 300, 2000).astype(np.float32)
    vis = cv2.applyColorMap(255 - ((d - 300) / 1700 * 255).astype(np.uint8), cv2.COLORMAP_JET)
    vis[depth == 0] = 0
    return vis


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=6.0)
    ap.add_argument("--embed", action="store_true")
    args = ap.parse_args()

    det = YuNetDetector()
    rec = None
    if args.embed and os.path.exists(SFACE_PATH):
        from backend.services.face_engine import SFaceRecognizer
        rec = SFaceRecognizer()

    frames, best = [], None
    with AstraCamera() as cam:
        print(f"Cameră deschisă (registration depth->RGB: {'DA' if cam.registered else 'NU'}). "
              f"Analizez {args.seconds:.0f} s...", flush=True)
        t_end, n = time.time() + args.seconds, 0
        while time.time() < t_end:
            bgr, depth = cam.read()
            n += 1
            face = largest_face(det.detect(bgr))
            if face is None:
                continue
            fr = liveness.analyze(face, depth)
            frames.append(fr)
            # cadrul ilustrativ: cel mai bun acoperit cu depth (scor detecție × acoperire)
            q = float(face[14]) * (0.1 + fr.coverage)
            if best is None or q > best[4]:
                best = (face, bgr, depth, fr, q)

    print(f"Cadre citite: {n}, cadre cu față: {len(frames)}")
    if not frames:
        print("REZULTAT: nicio față detectată — așază-te în fața camerei (0.4–1.2 m) și reîncearcă.")
        return 2

    verdict, stats = liveness.aggregate(frames)
    print("Statistici:", stats)
    face, bgr, depth, fr, _ = best
    if rec is not None:
        emb = rec.embed(bgr, face)
        print(f"Embedding SFace: {emb.shape[0]} valori, normă {np.linalg.norm(emb):.3f}")

    # imagine adnotată
    vis = bgr.copy()
    x, y, w, h = face[:4].astype(int)
    color = {"LIVE": (0, 200, 0), "FRAUD": (0, 0, 255)}.get(verdict, (0, 200, 255))
    cv2.rectangle(vis, (x, y), (x + w, y + h), color, 2)
    for k in range(5):
        cv2.circle(vis, (int(face[4 + 2 * k]), int(face[5 + 2 * k])), 3, (0, 0, 255), -1)
    cv2.putText(vis, f"{verdict}  relief {fr.nose_relief_mm:.0f}mm  rms {fr.plane_rms_mm:.1f}mm",
                (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2, cv2.LINE_AA)
    dv = colorize(depth)
    cv2.rectangle(dv, (x, y), (x + w, y + h), (255, 255, 255), 2)
    cv2.imwrite(os.path.normpath(OUT), np.hstack((vis, dv)))
    print(f"Imagine: {os.path.normpath(OUT)}")

    hints = {"TOO_CLOSE": "ești prea aproape (sub ~40 cm) — fă un pas înapoi",
             "TOO_FAR": "ești prea departe — apropie-te la 0.5–1 m",
             "INCOMPLETE": "fața iese din cadru — centrează-te în fața camerei",
             "UNCERTAIN": "relief insuficient de clar — privește drept spre cameră, la 0.5–0.8 m"}
    msg = {"LIVE": "persoană reală 3D (relief facial confirmat)",
           "FRAUD": "FRAUDĂ — suprafață plană / fără date depth / mărime nereală (poză sau telefon)",
           "UNCERTAIN": "nesigur — " + hints.get(stats["dominant"], hints["UNCERTAIN"])}[verdict]
    print(f"REZULTAT: {verdict} — {msg}")
    return 0 if verdict == "LIVE" else 1


if __name__ == "__main__":
    sys.exit(main())
