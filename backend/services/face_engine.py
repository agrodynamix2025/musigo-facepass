"""Detecție (YuNet 2023mar) și recunoaștere (SFace 2021dec) facială cu OpenCV DNN.

OpenCV de pe placă e 4.6 (apt), iar `cv2.FaceDetectorYN` din 4.6 nu suportă YuNet 2023mar
(cere >= 4.8). De aceea rulăm modelul cu `cv2.dnn` și decodăm ieșirile aici — port fidel al
`FaceDetectorYNImpl::postProcess` din OpenCV 4.8 (modules/objdetect/src/face_detect.cpp).

Format față (identic cu FaceDetectorYN, ca să meargă direct cu FaceRecognizerSF.alignCrop):
  [x, y, w, h, re_x, re_y, le_x, le_y, nose_x, nose_y, rm_x, rm_y, lm_x, lm_y, score]
  (re = ochiul drept, le = ochiul stâng, rm/lm = colțurile gurii, din perspectiva persoanei)
"""
from __future__ import annotations

import os

import cv2
import numpy as np

MODELS_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "models")
YUNET_PATH = os.path.normpath(os.path.join(MODELS_DIR, "yunet.onnx"))
SFACE_PATH = os.path.normpath(os.path.join(MODELS_DIR, "sface.onnx"))
STRIDES = (8, 16, 32)


class YuNetDetector:
    def __init__(self, model_path: str = YUNET_PATH, score_threshold: float = 0.7,
                 nms_threshold: float = 0.3, top_k: int = 50):
        self.net = cv2.dnn.readNet(model_path)
        self.score_threshold = score_threshold
        self.nms_threshold = nms_threshold
        self.top_k = top_k
        self.out_names = [f"{k}_{s}" for s in STRIDES for k in ("cls", "obj", "bbox", "kps")]

    def detect(self, bgr: np.ndarray) -> np.ndarray:
        """Returnează un array (N, 15) cu fețele, sortate descrescător după scor."""
        h, w = bgr.shape[:2]
        pad_w, pad_h = (w + 31) // 32 * 32, (h + 31) // 32 * 32   # intrarea trebuie multiplu de 32
        img = bgr if (pad_w, pad_h) == (w, h) else cv2.copyMakeBorder(
            bgr, 0, pad_h - h, 0, pad_w - w, cv2.BORDER_CONSTANT, value=0)
        self.net.setInput(cv2.dnn.blobFromImage(img))           # BGR, scală 1, fără medie (ca în 4.8)
        outs = dict(zip(self.out_names, self.net.forward(self.out_names)))

        faces = []
        for s in STRIDES:
            cols, rows = pad_w // s, pad_h // s
            cls = np.clip(outs[f"cls_{s}"].reshape(-1), 0, 1)
            obj = np.clip(outs[f"obj_{s}"].reshape(-1), 0, 1)
            score = np.sqrt(cls * obj)
            keep = np.where(score >= self.score_threshold)[0]
            if keep.size == 0:
                continue
            bbox = outs[f"bbox_{s}"].reshape(-1, 4)[keep]
            kps = outs[f"kps_{s}"].reshape(-1, 10)[keep]
            r, c = (keep // cols).astype(np.float32), (keep % cols).astype(np.float32)
            cx, cy = (c + bbox[:, 0]) * s, (r + bbox[:, 1]) * s
            bw, bh = np.exp(bbox[:, 2]) * s, np.exp(bbox[:, 3]) * s
            f = np.zeros((keep.size, 15), np.float32)
            f[:, 0], f[:, 1], f[:, 2], f[:, 3] = cx - bw / 2, cy - bh / 2, bw, bh
            for n in range(5):
                f[:, 4 + 2 * n] = (kps[:, 2 * n] + c) * s
                f[:, 5 + 2 * n] = (kps[:, 2 * n + 1] + r) * s
            f[:, 14] = score[keep]
            faces.append(f)
        if not faces:
            return np.zeros((0, 15), np.float32)
        faces = np.concatenate(faces)
        idx = cv2.dnn.NMSBoxes(faces[:, :4].tolist(), faces[:, 14].tolist(),
                               self.score_threshold, self.nms_threshold, top_k=self.top_k)
        idx = np.array(idx).reshape(-1)
        faces = faces[idx]
        return faces[np.argsort(-faces[:, 14])]


class SFaceRecognizer:
    """Embedding SFace (128 float32) + similaritate cosinus."""

    def __init__(self, model_path: str = SFACE_PATH):
        self.rec = cv2.FaceRecognizerSF.create(model_path, "")

    def embed(self, bgr: np.ndarray, face: np.ndarray) -> np.ndarray:
        aligned = self.rec.alignCrop(bgr, face[:14].reshape(1, -1).astype(np.float32))
        feat = self.rec.feature(aligned).reshape(-1).astype(np.float32)
        return feat / (np.linalg.norm(feat) + 1e-9)

    @staticmethod
    def cosine(a: np.ndarray, b: np.ndarray) -> float:
        a = a / (np.linalg.norm(a) + 1e-9)
        b = b / (np.linalg.norm(b) + 1e-9)
        return float(np.dot(a, b))


def largest_face(faces: np.ndarray) -> np.ndarray | None:
    if faces is None or len(faces) == 0:
        return None
    return faces[np.argmax(faces[:, 2] * faces[:, 3])]
