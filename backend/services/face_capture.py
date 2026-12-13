"""Captură facială cu liveness 3D: mai multe cadre Astra S -> verdict + embedding SFace mediu."""
from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

from backend.services import liveness
from backend.services.face_engine import SFaceRecognizer, YuNetDetector, largest_face


@dataclass
class CaptureResult:
    verdict: str                     # LIVE | FRAUD | UNCERTAIN | NO_FACE
    stats: dict = field(default_factory=dict)
    embedding: np.ndarray | None = None
    hint: str = ""


HINTS = {
    "TOO_CLOSE": "Sunteți prea aproape. Vă rugăm să faceți un pas înapoi.",
    "TOO_FAR": "Vă rugăm să vă apropiați puțin de cameră.",
    "INCOMPLETE": "Vă rugăm să vă așezați central, în fața camerei.",
    "UNCERTAIN": "Vă rugăm să priviți drept spre cameră.",
    "NO_FACE": "Nu vă văd fața. Vă rugăm să priviți spre cameră.",
}


# Rapid (cerință: detecție + scanare în maxim 5 s): LIVE = ≥ 3 cadre LIVE din 5 consecutive.
LIVE_WINDOW, LIVE_NEED, MIN_FRAMES = 5, 3, 3


def capture(cam, det: YuNetDetector, rec: SFaceRecognizer, seconds: float = 5.0,
            max_embeddings: int = 3) -> CaptureResult:
    seconds = min(seconds, 5.0)
    for _ in range(3):                         # golește cadrele vechi din coada OpenNI
        cam.read()
    frames: list[liveness.LivenessFrame] = []
    embs: list[tuple[float, np.ndarray]] = []
    end = time.time() + seconds
    while time.time() < end:
        bgr, depth = cam.read()
        face = largest_face(det.detect(bgr))
        if face is None:
            continue
        fr = liveness.analyze(face, depth)
        frames.append(fr)
        if fr.verdict == "LIVE" and face[14] >= 0.8:
            embs.append((float(face[14]), rec.embed(bgr, face)))
            embs = sorted(embs, key=lambda e: -e[0])[:max_embeddings]
        # oprire anticipată: destule embedding-uri ȘI aceeași regulă ca decizia finală
        # (≥ 6 cadre LIVE în ultimele 10), altfel continuăm până expiră timpul
        if len(embs) >= max_embeddings and len(frames) >= MIN_FRAMES and \
                sum(f.verdict == "LIVE" for f in frames[-LIVE_WINDOW:]) >= LIVE_NEED:
            break
    if not frames:
        return CaptureResult("NO_FACE", hint=HINTS["NO_FACE"])
    verdict, stats = liveness.aggregate(frames, min_frames=MIN_FRAMES, ratio=LIVE_NEED / LIVE_WINDOW,
                                        window=LIVE_WINDOW)
    emb = None
    if embs:
        emb = np.mean([e for _, e in embs], axis=0)
        emb = emb / (np.linalg.norm(emb) + 1e-9)
    if verdict == "LIVE" and emb is None:
        verdict = "UNCERTAIN"
    hint = ""
    if verdict != "LIVE":
        dist = stats.get("median_distance_mm") or 0
        if 0 < dist < 600 or stats.get("dominant") == "TOO_CLOSE":
            hint = HINTS["TOO_CLOSE"]                 # zona ideală pentru Astra S: 0.6–1.0 m
        elif dist > 1200:
            hint = HINTS["TOO_FAR"]
        else:
            hint = HINTS.get(stats.get("dominant", ""), HINTS["UNCERTAIN"])
    stats["embeddings"] = len(embs)
    return CaptureResult(verdict, stats, emb, hint)
