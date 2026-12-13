"""Anti-fraudă 3D (liveness) pe harta de adâncime Astra S, aliniată pe RGB.

O față reală are relief: nasul e cu ~15–35 mm mai aproape decât obrajii și fruntea, iar suprafața
feței deviază clar de la un plan. O poză tipărită sau un ecran de telefon e (aproape) plan, iar
ecranele lucioase dau adesea zone fără date depth. În plus, comparăm mărimea fizică a feței
(px → mm, din adâncime) — o față afișată pe telefon e mult mai mică decât una reală.

Pragurile sunt pornire rezonabilă pentru Astra S la 0.4–1.2 m; calibrează-le cu `scripts/face_test.py`.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

from backend.services.astra_camera import FX

# Praguri (mm / fracții)
MIN_COVERAGE = 0.50          # fracția de pixeli cu depth valid în zona feței
NODEPTH_COVERAGE = 0.25      # sub asta: ecran lucios / lipsă date => suspect
MIN_NOSE_RELIEF_MM = 8.0     # nasul față de planul feței (real: ~15–35 mm)
MIN_PLANE_RMS_MM = 4.0       # abaterea RMS a feței de la plan (real: ~6–20 mm)
FLAT_NOSE_MM = 4.0           # sub ambele => suprafață plană = fraudă
FLAT_RMS_MM = 3.0
FACE_WIDTH_MM = (100.0, 260.0)   # lățimea bbox YuNet a unei fețe reale de adult
MIN_DIST_MM, MAX_DIST_MM = 350, 1500
# lățimea în pixeli a unei fețe (~150 mm) la 400 mm: 150 * FX / 400 ≈ 195 px => mai mare = prea aproape
TOO_CLOSE_FACE_PX = 180
REAL_FACE_MM = 150.0         # lățimea tipică a bbox-ului YuNet pe o față de adult
NEAR_RANGE_MM = 600          # sub asta depth-ul Astra S devine nesigur => lipsa lui nu e dovadă de fraudă


@dataclass
class LivenessFrame:
    verdict: str              # LIVE | SPOOF_FLAT | SPOOF_NO_DEPTH | SPOOF_SIZE | TOO_CLOSE | TOO_FAR | UNCERTAIN
    coverage: float = 0.0
    distance_mm: float = 0.0
    nose_relief_mm: float = 0.0
    plane_rms_mm: float = 0.0
    face_width_mm: float = 0.0
    why: str = ""             # motivul unui UNCERTAIN (diagnostic)

    def as_dict(self):
        return {k: (round(v, 3) if isinstance(v, float) else v) for k, v in asdict(self).items()}


def _patch_median(depth: np.ndarray, x: float, y: float, r: int) -> float:
    h, w = depth.shape
    x0, x1 = max(int(x) - r, 0), min(int(x) + r + 1, w)
    y0, y1 = max(int(y) - r, 0), min(int(y) + r + 1, h)
    p = depth[y0:y1, x0:x1]
    p = p[p > 0]
    return float(np.median(p)) if p.size >= 3 else 0.0


def analyze(face: np.ndarray, depth: np.ndarray) -> LivenessFrame:
    """face = rând YuNet (15 valori), depth = uint16 mm aliniat pe RGB."""
    x, y, w, h = face[:4]
    re, le, nose, rm, lm = (face[4 + 2 * k: 6 + 2 * k] for k in range(5))
    H, W = depth.shape

    # Față tăiată de marginea imaginii => cere repoziționare (nu e fraudă)
    if x < -0.1 * w or y < -0.1 * h or x + w > W + 0.1 * w or y + h > H + 0.1 * h:
        return LivenessFrame("INCOMPLETE")

    # Zona centrală a feței (fără păr / fundal de pe margini)
    x0, x1 = int(max(x + 0.15 * w, 0)), int(min(x + 0.85 * w, W))
    y0, y1 = int(max(y + 0.10 * h, 0)), int(min(y + 0.90 * h, H))
    roi = depth[y0:y1, x0:x1]
    if roi.size == 0:
        return LivenessFrame("UNCERTAIN")
    valid = roi > 0
    coverage = float(valid.mean())
    if coverage < NODEPTH_COVERAGE:
        # Lipsa depth NU e automat fraudă: sub ~40–55 cm senzorul măsoară prost sau deloc.
        # Distanța estimată din mărimea feței (o față reală are ~150 mm lățime):
        z_est = REAL_FACE_MM * FX / max(w, 1)
        if w >= TOO_CLOSE_FACE_PX or z_est < NEAR_RANGE_MM:
            return LivenessFrame("TOO_CLOSE", coverage=coverage, distance_mm=z_est)
        # Inel în jurul feței: dacă scena din jur are depth, dar fața nu => ecran lucios / poză
        rx0, rx1 = int(max(x - 0.5 * w, 0)), int(min(x + 1.5 * w, W))
        ry0, ry1 = int(max(y - 0.3 * h, 0)), int(min(y + 1.3 * h, H))
        ring = depth[ry0:ry1, rx0:rx1].copy()
        ring[max(int(y) - ry0, 0):max(int(y + h) - ry0, 0), max(int(x) - rx0, 0):max(int(x + w) - rx0, 0)] = 0
        ring_valid = ring[ring > 0]
        ring_cov = ring_valid.size / max(ring.size - int(w * h), 1)
        if ring_cov >= 0.30 and np.median(ring_valid) < MAX_DIST_MM:
            return LivenessFrame("SPOOF_NO_DEPTH", coverage=coverage, distance_mm=float(np.median(ring_valid)))
        return LivenessFrame("UNCERTAIN", coverage=coverage, why="putin_depth")

    dist = float(np.median(roi[valid]))
    width_mm = float(w * dist / FX)
    res = LivenessFrame("UNCERTAIN", coverage=coverage, distance_mm=dist, face_width_mm=width_mm)
    if dist < MIN_DIST_MM:
        res.verdict = "TOO_CLOSE"
        return res
    if dist > MAX_DIST_MM:
        res.verdict = "TOO_FAR"
        return res

    # Elimină punctele departe de față (fundal prins în ROI): păstrează ±120 mm de mediană
    ys, xs = np.nonzero(valid)
    zs = roi[ys, xs].astype(np.float32)
    near = np.abs(zs - dist) < 120
    xs, ys, zs = xs[near] + x0, ys[near] + y0, zs[near]
    if zs.size < 50:
        res.why = "putine_puncte"
        return res

    # Plan robust z = a*x + b*y + c (două treceri: a doua doar pe inlieri)
    A = np.column_stack([xs, ys, np.ones_like(xs)]).astype(np.float32)
    coef, *_ = np.linalg.lstsq(A, zs, rcond=None)
    resid = zs - A @ coef
    inl = np.abs(resid) < max(3 * np.std(resid), 5)
    coef, *_ = np.linalg.lstsq(A[inl], zs[inl], rcond=None)
    resid = zs - A @ coef
    plane_rms = float(np.sqrt(np.mean(resid ** 2)))

    # Relieful nasului: cât e nasul mai aproape decât planul feței, în punctul nasului
    eye_dist = float(np.linalg.norm(re - le))
    r = max(2, int(0.08 * eye_dist))
    z_nose = _patch_median(depth, nose[0], nose[1], r)
    if z_nose <= 0:                       # gaură de depth pe vârful nasului (umbra proiectorului IR)
        z_nose = _patch_median(depth, nose[0], nose[1], 2 * r)
    plane_at_nose = float(coef[0] * nose[0] + coef[1] * nose[1] + coef[2])
    # verificare suplimentară: nas vs. media obraji + frunte
    eye_c, mouth_c = (re + le) / 2, (rm + lm) / 2
    up = (eye_c - mouth_c) / (np.linalg.norm(eye_c - mouth_c) + 1e-6)
    forehead = eye_c + up * 0.55 * eye_dist
    cheek_r = (re + rm) / 2 + (re - nose) * 0.25
    cheek_l = (le + lm) / 2 + (le - nose) * 0.25
    ref = [_patch_median(depth, p[0], p[1], r) for p in (forehead, cheek_r, cheek_l)]
    ref = [v for v in ref if v > 0]
    if z_nose <= 0 or not ref:
        res.why = "nas_fara_depth" if z_nose <= 0 else "obraji_fara_depth"
        return res
    relief_plane = plane_at_nose - z_nose
    relief_pts = float(np.mean(ref)) - z_nose
    res.nose_relief_mm = float(min(relief_plane, relief_pts))   # conservator: ambele trebuie să arate relief
    res.plane_rms_mm = plane_rms

    size_ok = FACE_WIDTH_MM[0] <= width_mm <= FACE_WIDTH_MM[1]
    if coverage >= MIN_COVERAGE and res.nose_relief_mm < FLAT_NOSE_MM and plane_rms < FLAT_RMS_MM:
        res.verdict = "SPOOF_FLAT"
    elif not size_ok:
        res.verdict = "SPOOF_SIZE"
    elif coverage >= MIN_COVERAGE and res.nose_relief_mm >= MIN_NOSE_RELIEF_MM and plane_rms >= MIN_PLANE_RMS_MM:
        res.verdict = "LIVE"
    else:
        res.why = ("acoperire_mica" if coverage < MIN_COVERAGE else
                   "relief_mic" if res.nose_relief_mm < MIN_NOSE_RELIEF_MM else "plan_rms_mic")
    return res


def aggregate(frames: list[LivenessFrame], min_frames: int = 5, ratio: float = 0.6, window: int = 10,
              max_spoof_ratio: float = 0.15) -> tuple[str, dict]:
    """Decizie finală pe mai multe cadre: LIVE / FRAUD / UNCERTAIN (+ statistici)."""
    n = len(frames)
    counts: dict[str, int] = {}
    for f in frames:
        counts[f.verdict] = counts.get(f.verdict, 0) + 1
    spoof = sum(v for k, v in counts.items() if k.startswith("SPOOF"))
    live = counts.get("LIVE", 0)

    def med(attr):
        vals = [getattr(f, attr) for f in frames if getattr(f, attr) > 0]
        return round(float(np.median(vals)), 1) if vals else 0.0

    reason = max(counts, key=counts.get) if counts else "NO_FACE"
    whys: dict[str, int] = {}
    for f in frames:
        if f.verdict == "UNCERTAIN":
            whys[f.why or "?"] = whys.get(f.why or "?", 0) + 1
    reliefs = [f.nose_relief_mm for f in frames if f.verdict in ("LIVE", "UNCERTAIN") and f.why != "nas_fara_depth"]
    stats = {"frames": n, "counts": counts, "dominant": reason, "median_distance_mm": med("distance_mm"),
             "median_nose_relief_mm": med("nose_relief_mm"), "median_plane_rms_mm": med("plane_rms_mm"),
             "median_face_width_mm": med("face_width_mm"), "median_coverage": med("coverage"),
             "uncertain_why": whys,
             "relief_all_median": round(float(np.median(reliefs)), 1) if reliefs else 0.0}
    # cea mai bună fereastră de `window` cadre consecutive: LIVE trebuie să fie CONSISTENT în timp.
    # (Captura se oprește imediat ce are destule cadre LIVE, deci raportul pe toată captura penaliza
    # cadrele de la început, cât persoana încă se așază; cadrele UNCERTAIN = zgomot, nu fraudă.)
    w = min(window, n)
    flags = [1 if f.verdict == "LIVE" else 0 for f in frames]
    best = max((sum(flags[i:i + w]) for i in range(n - w + 1)), default=0)
    stats["best_window_live"] = f"{best}/{w}"
    if n < min_frames:
        return "UNCERTAIN", stats
    if spoof >= ratio * n:
        return "FRAUD", stats
    if best >= ratio * w and live >= min_frames and spoof <= max_spoof_ratio * n:
        return "LIVE", stats
    return "UNCERTAIN", stats
