"""Orbbec Astra S (2bc5:0402) prin OpenNI2: cadre RGB + Depth înregistrat (aliniat pe RGB).

Necesită wrapper-ul `openni` PATCH-UIT (OniDeviceInfo cu serialNumber = 1028 octeți) din
~/facepass/venv. Fără patch, driverul Orbbec corupe heap-ul la deschiderea camerei.
"""
from __future__ import annotations

import logging
import threading
import time

import numpy as np
from openni import openni2
from openni import _openni2 as c_api

from backend.config import settings

log = logging.getLogger("facepass.camera")
W, H, FPS = 640, 480, 30
# Focala aproximativă a camerei RGB Astra S la 640x480 (FOV orizontal ~63°): 320 / tan(31.5°)
FX = 520.0


class AstraCamera:
    """Utilizare:  with AstraCamera() as cam: rgb, depth = cam.read()

    rgb   = np.uint8  (H, W, 3) în ordinea BGR (gata pentru OpenCV)
    depth = np.uint16 (H, W) în mm, aliniat pe RGB; 0 = fără date
    """

    _lock = threading.Lock()   # OpenNI2 + driverul Orbbec: o singură instanță pe proces

    def __init__(self, redist: str | None = None, registration: bool = True):
        self.redist = redist or settings.openni2_redist
        self.registration = registration
        self.dev = self.depth = self.color = None
        self.registered = False
        # fir de citire continuă (opțional): poarta consumă cadrele cu read(), previzualizarea web cu peek()
        self._grab_th: threading.Thread | None = None
        self._grab_run = False
        self._cond = threading.Condition()
        self._latest: tuple[np.ndarray, np.ndarray] | None = None
        self._seq = 0
        self._read_seq = 0

    def open(self) -> "AstraCamera":
        if not AstraCamera._lock.acquire(timeout=5):
            raise RuntimeError("Camera Astra este deja folosită în acest proces")
        try:
            openni2.initialize(self.redist)
            self.dev = openni2.Device.open_any()
            self.depth = self.dev.create_depth_stream()
            self._mode(self.depth, c_api.OniPixelFormat.ONI_PIXEL_FORMAT_DEPTH_1_MM)
            self.color = self.dev.create_color_stream()
            self._mode(self.color, c_api.OniPixelFormat.ONI_PIXEL_FORMAT_RGB888)
            self.depth.start()
            self.color.start()
            if self.registration:
                try:
                    self.dev.set_image_registration_mode(openni2.IMAGE_REGISTRATION_DEPTH_TO_COLOR)
                    self.registered = True
                except Exception as e:   # unele firmware-uri nu suportă
                    log.warning("Registration depth->color indisponibil: %s", e)
            try:
                self.dev.set_depth_color_sync_enabled(True)
            except Exception:
                pass
            for _ in range(5):            # lasă auto-expunerea să se stabilizeze
                self.read()
            return self
        except Exception:
            self.close()
            raise

    @staticmethod
    def _mode(stream, fmt):
        try:
            stream.set_video_mode(c_api.OniVideoMode(pixelFormat=fmt, resolutionX=W, resolutionY=H, fps=FPS))
        except Exception as e:
            log.warning("Modul %dx%d@%d indisponibil: %s", W, H, FPS, e)

    # ------------------------------------------------------------------ fir de citire
    def start_grabber(self) -> None:
        """Citește continuu cadrele într-un fir separat. După asta, read() întoarce următorul cadru nou,
        iar peek() ultimul cadru, fără să-l „consume” (pentru previzualizare)."""
        if self._grab_th is not None:
            return
        self._grab_run = True
        self._grab_th = threading.Thread(target=self._grab_loop, name="astra-grab", daemon=True)
        self._grab_th.start()

    def _grab_loop(self) -> None:
        while self._grab_run:
            try:
                frame = self._read_raw()
            except Exception as e:
                log.warning("Eroare la citirea camerei: %s", e)
                time.sleep(0.1)
                continue
            with self._cond:
                self._latest = frame
                self._seq += 1
                self._cond.notify_all()

    def peek(self) -> tuple[int, tuple[np.ndarray, np.ndarray] | None]:
        """(număr cadru, (BGR, depth)) — ultimul cadru; nu modifica array-urile primite."""
        with self._cond:
            return self._seq, self._latest

    def read(self) -> tuple[np.ndarray, np.ndarray]:
        if not self._grab_run:
            return self._read_raw()
        with self._cond:
            if not self._cond.wait_for(lambda: self._seq != self._read_seq, timeout=3.0):
                raise RuntimeError("Camera Astra nu mai trimite cadre")
            self._read_seq = self._seq
            bgr, depth = self._latest
        return bgr.copy(), depth.copy()

    def _read_raw(self) -> tuple[np.ndarray, np.ndarray]:
        df = self.depth.read_frame()
        depth = np.frombuffer(df.get_buffer_as_uint16(), dtype=np.uint16).reshape(df.height, df.width).copy()
        cf = self.color.read_frame()
        rgb = np.frombuffer(cf.get_buffer_as_uint8(), dtype=np.uint8).reshape(cf.height, cf.width, 3)
        return rgb[:, :, ::-1].copy(), depth

    def read_depth(self) -> np.ndarray:
        df = self.depth.read_frame()
        return np.frombuffer(df.get_buffer_as_uint16(), dtype=np.uint16).reshape(df.height, df.width).copy()

    def close(self) -> None:
        if self._grab_th is not None:          # întâi firul de citire, apoi stream-urile
            self._grab_run = False
            self._grab_th.join(timeout=2)
            self._grab_th = None
        # Ordinea contează pentru driverul Orbbec: întâi stream-urile, apoi device-ul.
        for s in (self.depth, self.color):
            if s is not None:
                try:
                    s.stop()
                    s.close()
                except Exception:
                    pass
        self.depth = self.color = None
        if self.dev is not None:
            try:
                self.dev.close()
            except Exception:
                pass
            self.dev = None
        try:
            openni2.unload()
        except Exception:
            pass
        if AstraCamera._lock.locked():
            AstraCamera._lock.release()

    def __enter__(self):
        return self.open()

    def __exit__(self, *exc):
        self.close()
