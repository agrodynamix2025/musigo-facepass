"""Previzualizare live a porții FacePass în browser (MJPEG + stare JSON), pe portul 8080.

Rulează ÎN procesul porții: camera Astra S poate fi deschisă de un singur proces, așa că pagina
folosește cadrele citite de poartă (AstraCamera.peek()), cu un detector YuNet propriu.

    http://<placa>:8080/          pagina (imagine + distanță + ghidare + starea porții)
    http://<placa>:8080/stream    MJPEG adnotat
    http://<placa>:8080/status    JSON (distanță, verdict liveness, mesaj de ghidare, stare poartă)

Distanțe (Astra S): sub 60 cm senzorul de adâncime e imprecis (relieful feței nu se mai măsoară
corect), peste ~1 m fața e mică; zona ideală pentru scanare e 60–100 cm.
"""
from __future__ import annotations

import json
import socket
import logging
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

from backend.services import liveness
from backend.services.astra_camera import FX
from backend.services.face_engine import YuNetDetector, largest_face

log = logging.getLogger("facepass.preview")

NEAR_MM, IDEAL_MIN_MM, IDEAL_MAX_MM, FAR_MM = 600, 600, 1000, 1200
REAL_FACE_MM = 150.0

# culori BGR
GREEN, YELLOW, ORANGE, RED, WHITE, GRAY = (60, 200, 60), (0, 215, 255), (0, 140, 255), (40, 40, 230), (255, 255, 255), (160, 160, 160)
STATE_COLORS = {"IDLE": (140, 60, 10), "SCANNING": (150, 60, 120), "SUCCESS": (60, 170, 40),
                "FRAUD": (30, 30, 200), "ERROR": (30, 30, 200)}


def _ascii(s: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(c for c in s if not unicodedata.combining(c) and ord(c) < 128)


class Preview:
    def __init__(self, cam, port: int = 8080, host: str = "0.0.0.0", fps: float = 20.0):
        self.cam, self.port, self.host, self.period = cam, port, host, 1.0 / fps
        self.det = YuNetDetector()
        self._cond = threading.Condition()
        self._jpeg: bytes | None = None
        self._jseq = 0
        self.info: dict = {"gate_state": "IDLE", "gate_text": "", "said": "", "face": False}
        self._run = False

    # ------------------------------------------------------------ apelate de poartă
    def set_gate(self, state: str, text: str = "") -> None:
        self.info["gate_state"] = state.replace("STATE_", "")
        self.info["gate_text"] = text

    def set_said(self, text: str) -> None:
        self.info["said"] = text

    # ------------------------------------------------------------ pornire
    def start(self) -> "Preview":
        self._run = True
        threading.Thread(target=self._annotate_loop, name="preview-annotate", daemon=True).start()
        preview = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                path = self.path.split("?")[0]
                if path == "/":
                    body = PAGE.encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                elif path == "/status":
                    body = json.dumps(preview.info, ensure_ascii=False).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                elif path == "/stream":
                    self.send_response(200)
                    self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    # tampon mic: pe o rețea lentă nu se adună secunde de cadre vechi; se trimite mereu cel mai nou
                    try:
                        self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 24 * 1024)
                    except OSError:
                        pass
                    last = 0
                    try:
                        while preview._run:
                            with preview._cond:
                                preview._cond.wait_for(lambda: preview._jseq != last or not preview._run, timeout=2)
                                jpg, last = preview._jpeg, preview._jseq
                            if jpg is None:
                                continue
                            self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                             + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n")
                    except (BrokenPipeError, ConnectionResetError):
                        pass
                else:
                    self.send_error(404)

        self.httpd = ThreadingHTTPServer((self.host, self.port), Handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, name="preview-http", daemon=True).start()
        log.info("Previzualizare live: http://%s:%d/", "localhost" if self.host in ("0.0.0.0", "127.0.0.1") else self.host,
                 self.port)
        return self

    def stop(self) -> None:
        self._run = False
        with self._cond:
            self._cond.notify_all()
        try:
            self.httpd.shutdown()
        except Exception:
            pass

    # ------------------------------------------------------------ analiză + desen
    def _annotate_loop(self) -> None:
        last_seq = 0
        while self._run:
            t0 = time.time()
            seq, frame = self.cam.peek()
            if frame is None or seq == last_seq:
                time.sleep(0.02)
                continue
            last_seq = seq
            try:
                img = self._annotate(*frame)
                img = cv2.resize(img, (480, 360), interpolation=cv2.INTER_AREA)   # mai mic: merge și pe Wi-Fi lent
                ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 60])
                if ok:
                    with self._cond:
                        self._jpeg, self._jseq = jpg.tobytes(), self._jseq + 1
                        self._cond.notify_all()
            except Exception as e:
                log.debug("preview: %s", e)
            time.sleep(max(0.0, self.period - (time.time() - t0)))

    def _guidance(self, dist_mm: float, verdict: str) -> tuple[str, str, tuple, bool]:
        """(mesaj pe imagine, mesaj în română pentru pagină, culoare, distanță bună?)"""
        if dist_mm <= 0:
            return "PRIVESTE SPRE CAMERA", "Privește spre cameră", YELLOW, False
        if dist_mm < NEAR_MM:
            return "PREA APROAPE - FA UN PAS INAPOI", "Prea aproape — fă un pas înapoi", ORANGE, False
        if dist_mm > FAR_MM:
            return "PREA DEPARTE - APROPIE-TE", "Prea departe — apropie-te (scanarea pornește sub 1,2 m)", ORANGE, False
        if dist_mm > IDEAL_MAX_MM:
            return "APROPIE-TE PUTIN", "Apropie-te puțin", YELLOW, False
        if verdict == "LIVE":
            return "DISTANTA BUNA - GATA DE SCANARE", "Distanță bună — gata de scanare ✔", GREEN, True
        return "DISTANTA BUNA - PRIVESTE DREPT IN CAMERA", "Distanță bună — privește drept în cameră", GREEN, True

    def _annotate(self, bgr: np.ndarray, depth: np.ndarray) -> np.ndarray:
        img = bgr.copy()
        h, w = img.shape[:2]
        face = largest_face(self.det.detect(bgr))
        info = {"face": face is not None, "distance_cm": None, "verdict": None, "nose_relief_mm": None,
                "plane_rms_mm": None, "face_width_mm": None, "good": False}
        dist = 0.0
        if face is not None:
            x, y, fw, fh = face[:4].astype(int)
            roi = depth[max(y, 0):max(y + fh, 0), max(x, 0):max(x + fw, 0)]
            valid = roi[roi > 0] if roi.size else roi
            dist = float(np.median(valid)) if valid.size > roi.size * 0.15 else 0.0
            if dist <= 0 and fw > 0:                  # fără adâncime (prea aproape): estimare din mărimea feței
                dist = REAL_FACE_MM * FX / fw
                info["distance_estimated"] = True
            fr = liveness.analyze(face, depth)
            info.update(verdict=fr.verdict, nose_relief_mm=round(fr.nose_relief_mm, 1),
                        plane_rms_mm=round(fr.plane_rms_mm, 1), face_width_mm=round(fr.face_width_mm))
            msg_img, msg, color, good = self._guidance(dist, fr.verdict)
            cv2.rectangle(img, (x, y), (x + fw, y + fh), color, 3)
            for i in range(5):                        # repere: ochi, nas, colțurile gurii
                cv2.circle(img, (int(face[4 + 2 * i]), int(face[5 + 2 * i])), 3, color, -1)
            label = f"{dist / 10:.0f} cm" + (" (estimat)" if info.get("distance_estimated") else "")
            cv2.putText(img, label, (x, max(30, y - 12)), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 0), 5, cv2.LINE_AA)
            cv2.putText(img, label, (x, max(30, y - 12)), cv2.FONT_HERSHEY_SIMPLEX, 1.1, color, 2, cv2.LINE_AA)
            info.update(distance_cm=round(dist / 10), good=good)
        else:
            msg_img, msg, color, good = "NICIO FATA - PRIVESTE SPRE CAMERA", "Nicio față detectată — privește spre cameră", GRAY, False
        info["guidance"] = msg

        # banda de jos: mesajul de ghidare
        cv2.rectangle(img, (0, h - 56), (w, h), (0, 0, 0), -1)
        (tw, _), _ = cv2.getTextSize(msg_img, cv2.FONT_HERSHEY_SIMPLEX, 0.85, 2)
        cv2.putText(img, msg_img, ((w - tw) // 2, h - 20), cv2.FONT_HERSHEY_SIMPLEX, 0.85, color, 2, cv2.LINE_AA)

        # rigla de distanță (dreapta): 30–150 cm, zona bună 60–100 cm
        x0, y0, y1 = w - 34, 60, h - 80
        lo, hi = 300.0, 1500.0
        to_y = lambda mm: int(y0 + (min(max(mm, lo), hi) - lo) / (hi - lo) * (y1 - y0))
        cv2.rectangle(img, (x0, y0), (x0 + 16, y1), (50, 50, 50), -1)
        cv2.rectangle(img, (x0, to_y(IDEAL_MIN_MM)), (x0 + 16, to_y(IDEAL_MAX_MM)), GREEN, -1)
        for mm in (500, 1000, 1500):
            cv2.putText(img, f"{mm // 10}", (x0 - 36, to_y(mm) + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, WHITE, 1, cv2.LINE_AA)
        if dist > 0:
            ym = to_y(dist)
            cv2.line(img, (x0 - 6, ym), (x0 + 22, ym), color, 4)

        # starea porții (stânga sus)
        st = self.info.get("gate_state", "IDLE")
        txt = _ascii(f"POARTA: {st}" + (f" - {self.info['gate_text']}" if self.info.get("gate_text") else ""))
        (tw, th), _ = cv2.getTextSize(txt, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
        cv2.rectangle(img, (0, 0), (tw + 16, th + 16), STATE_COLORS.get(st, (80, 80, 80)), -1)
        cv2.putText(img, txt, (8, th + 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, WHITE, 2, cv2.LINE_AA)

        # miniatură depth (stânga jos)
        d = cv2.resize(depth, (160, 120), interpolation=cv2.INTER_NEAREST).astype(np.float32)
        d8 = np.where(d > 0, 255 - np.clip((d - 300) / 1200 * 255, 0, 255), 0).astype(np.uint8)
        thumb = cv2.applyColorMap(d8, cv2.COLORMAP_JET)
        thumb[d8 == 0] = 0
        img[h - 56 - 124:h - 56 - 4, 4:164] = thumb
        cv2.rectangle(img, (3, h - 56 - 125), (165, h - 56 - 3), WHITE, 1)

        info.update(gate_state=st, gate_text=self.info.get("gate_text", ""), said=self.info.get("said", ""))
        self.info = info
        return img


PAGE = """<!DOCTYPE html>
<html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FacePass — previzualizare cameră</title>
<style>
  body { margin:0; background:#0b1020; color:#e8ecf4; font-family:-apple-system, system-ui, sans-serif; }
  .wrap { display:flex; gap:20px; padding:20px; align-items:flex-start; flex-wrap:wrap; }
  img { width:min(100%, 900px); border-radius:10px; border:4px solid #333; }
  .panel { flex:1; min-width:280px; }
  .big { font-size:64px; font-weight:800; line-height:1; }
  .guide { font-size:28px; font-weight:700; padding:16px; border-radius:10px; margin:14px 0; background:#333; }
  .good { background:#1e7d32; } .warn { background:#b26a00; } .none { background:#444; }
  .state { display:inline-block; padding:6px 12px; border-radius:6px; font-weight:700; background:#1f3b73; }
  .SUCCESS { background:#1e7d32; } .FRAUD, .ERROR { background:#b71c1c; } .SCANNING { background:#6a1b9a; }
  table { border-collapse:collapse; margin-top:10px; } td { padding:4px 10px; color:#aab; } td b { color:#e8ecf4; }
  .said { margin-top:14px; font-style:italic; color:#cfd8e3; }
  .hint { color:#8a94a8; font-size:14px; margin-top:16px; }
</style></head><body>
<div class="wrap">
  <img id="cam" src="/stream" alt="camera">
  <div class="panel">
    <div><span id="state" class="state">POARTA: IDLE</span> <span id="gtext"></span></div>
    <div class="big" id="dist">—</div>
    <div class="guide none" id="guide">Se conectează…</div>
    <table>
      <tr><td>Verdict 3D (cadru curent)</td><td><b id="verdict">—</b></td></tr>
      <tr><td>Relieful nasului</td><td><b id="relief">—</b> (≥ 8 mm)</td></tr>
      <tr><td>Abatere de la plan</td><td><b id="rms">—</b> (≥ 4 mm)</td></tr>
      <tr><td>Lățimea feței</td><td><b id="width">—</b> (100–260 mm)</td></tr>
    </table>
    <div class="said" id="said"></div>
    <div class="hint">Zona ideală: <b>60–100 cm</b> de cameră, privind drept. Scanarea pornește automat sub 1,2 m.</div>
  </div>
</div>
<script>
async function tick() {
  try {
    const s = await (await fetch('/status', {cache: 'no-store'})).json();
    document.getElementById('dist').textContent = s.distance_cm ? s.distance_cm + ' cm' : '—';
    const g = document.getElementById('guide');
    g.textContent = s.guidance || '—';
    g.className = 'guide ' + (!s.face ? 'none' : (s.good ? 'good' : 'warn'));
    const st = document.getElementById('state');
    st.textContent = 'POARTA: ' + (s.gate_state || '?'); st.className = 'state ' + (s.gate_state || '');
    document.getElementById('gtext').textContent = s.gate_text || '';
    document.getElementById('verdict').textContent = s.verdict || '—';
    document.getElementById('relief').textContent = s.nose_relief_mm != null ? s.nose_relief_mm + ' mm' : '—';
    document.getElementById('rms').textContent = s.plane_rms_mm != null ? s.plane_rms_mm + ' mm' : '—';
    document.getElementById('width').textContent = s.face_width_mm ? s.face_width_mm + ' mm' : '—';
    document.getElementById('said').textContent = s.said ? '🔊 „' + s.said + '”' : '';
  } catch (e) {}
  setTimeout(tick, 300);
}
tick();
</script>
</body></html>
"""
