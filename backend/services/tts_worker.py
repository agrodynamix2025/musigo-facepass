"""Worker TTS persistent (Piper, voce ro_RO-mihai-medium) — rulează în venv-ul AMI (~/ami/.venv).

De ce proces separat: piper-tts/onnxruntime din ~/ami/.venv folosesc numpy 2, iar OpenCV 4.6 din
venv-ul FacePass e compilat pentru numpy 1.x. Modelul se încarcă o singură dată (~0.6 s), apoi
fiecare frază se sintetizează în ~0.1 × durata ei și se redă prin PipeWire (difuzorul WM8960).

Protocol (stdin/stdout, câte o linie JSON):
  -> {"text": "Bun venit!"}      <- {"ok": true, "seconds": 1.2}
  -> {"cmd": "quit"}
Importă DOAR pachete din venv-ul AMI (fără module FacePass).
"""
import json
import subprocess
import sys
import time

from piper_tts import PiperVoice, SynthesisConfig

MODEL = sys.argv[1] if len(sys.argv) > 1 else "/home/arduino/ami/models/tts/ro_RO-mihai-medium.onnx"
VOLUME = float(sys.argv[2]) if len(sys.argv) > 2 else 0.8

voice = PiperVoice.load(MODEL)
rate = voice.config.sample_rate
cfg = SynthesisConfig(length_scale=1.08, noise_scale=0.5, noise_w_scale=0.6)
list(voice.synthesize("Bună.", cfg))   # încălzire
print(json.dumps({"ready": True, "rate": rate}), flush=True)

for line in sys.stdin:
    try:
        req = json.loads(line)
    except ValueError:
        continue
    if req.get("cmd") == "quit":
        break
    text = (req.get("text") or "").strip()
    if not text:
        print(json.dumps({"ok": True, "seconds": 0}), flush=True)
        continue
    t0 = time.time()
    try:
        pcm = b"".join(c.audio_int16_bytes for c in voice.synthesize(text, cfg))
        silence = b"\x00\x00" * int(rate * 0.15)
        subprocess.run(["pw-cat", "--playback", "--rate", str(rate), "--channels", "1", "--format", "s16",
                        "--volume", str(VOLUME), "-"], input=silence + pcm + silence, check=True, timeout=120)
        print(json.dumps({"ok": True, "seconds": round(time.time() - t0, 2),
                          "audio_s": round(len(pcm) / 2 / rate, 2)}), flush=True)
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}), flush=True)
