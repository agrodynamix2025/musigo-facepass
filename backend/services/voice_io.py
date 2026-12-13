"""Voce offline în română pe WM8960 Audio HAT (prin PipeWire): TTS Piper + STT Whisper pe NPU.

- TTS: Piper ro_RO-mihai-medium, într-un worker separat (venv AMI, vezi tts_worker.py).
- Microfon: `pw-record` 16 kHz mono de pe sursa implicită (HAT Microphones) + VAD pe energie
  cu prag adaptiv (zgomotul de fond din sală e mare).
- STT: serviciul `ami-stt` (Whisper large-v3-turbo pe NPU, port 8095) — protocol portat din
  ~/ami/ami/stt_npu.py. ATENȚIE: serviciul acceptă O SINGURĂ sesiune; dacă AMI (ami.service)
  rulează, sesiunea e ocupată => SttBusy, iar poarta continuă doar cu NFC.
- Potrivire fuzzy a numelui rostit cu lista de invitați (rapidfuzz, fără diacritice).
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import queue
import re
import subprocess
import threading
import time
import unicodedata
import wave
from dataclasses import dataclass

import httpx
import numpy as np
import websockets
from rapidfuzz import fuzz, process

log = logging.getLogger("facepass.voice")

AMI_PY = os.path.expanduser("~/ami/.venv/bin/python")
TTS_MODEL = os.path.expanduser("~/ami/models/tts/ro_RO-mihai-medium.onnx")
USE_PRIME = False
PRIME_WAV = os.path.expanduser("~/ami/models/stt/amorsa_ro.wav")   # „Bună ziua.” — ajută Whisper să aleagă româna
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tts_worker.py")
RATE = 16000
CHUNK = 1600                       # 100 ms
ENV = {**os.environ, "XDG_RUNTIME_DIR": f"/run/user/{os.getuid()}"}


# ============================== TTS ==============================
def set_speaker_max_volume() -> None:
    """Difuzorul HAT la volum maxim: PipeWire 100%, amplificatorul WM8960 „HAT Speaker” +6 dB,
    boost clasa D (AC/DC) maxim. Reglajele sunt ale sistemului (le folosește și AMI)."""
    cmds = [["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", "1.0"],
            ["amixer", "-c", "0", "-q", "sset", "HAT Speaker", "127"],
            ["amixer", "-c", "0", "-q", "sset", "HAT Speaker AC", "5"],
            ["amixer", "-c", "0", "-q", "sset", "HAT Speaker DC", "5"]]
    for c in cmds:
        try:
            subprocess.run(c, env=ENV, timeout=5, check=True, capture_output=True)
        except Exception as e:
            log.warning("Volum: %s a eșuat: %s", " ".join(c), e)
    log.info("Difuzor HAT la volum maxim")


class Speaker:
    def __init__(self, volume: float = 1.0):
        self.volume = volume
        self.proc: subprocess.Popen | None = None
        self.lock = threading.Lock()

    def start(self) -> None:
        if self.proc and self.proc.poll() is None:
            return
        self.proc = subprocess.Popen([AMI_PY, WORKER, TTS_MODEL, str(self.volume)], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, text=True, env=ENV, bufsize=1)
        ready = json.loads(self.proc.stdout.readline() or "{}")
        if not ready.get("ready"):
            raise RuntimeError("Worker-ul TTS nu a pornit")
        log.info("TTS gata (Piper ro_RO-mihai-medium, %s Hz)", ready.get("rate"))

    def say(self, text: str) -> None:
        """Vorbește și așteaptă până termină fraza."""
        log.info("🔊 %s", text)
        with self.lock:
            self.start()
            self.proc.stdin.write(json.dumps({"text": text}, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()
            res = json.loads(self.proc.stdout.readline() or "{}")
        if not res.get("ok"):
            log.warning("TTS eșuat: %s", res.get("error"))

    def siren(self, seconds: float = 3.0) -> None:
        """Sirenă de alarmă pe difuzor (ton care urcă și coboară 650–1450 Hz), apoi revine la voce."""
        import wave

        import numpy as np
        path = f"/tmp/facepass-siren-{int(seconds * 10)}.wav"
        if not os.path.exists(path):
            rate = 22050
            t = np.arange(int(rate * seconds)) / rate
            freq = 1050 + 400 * np.sin(2 * np.pi * 1.6 * t)              # 1,6 cicluri pe secundă
            phase = 2 * np.pi * np.cumsum(freq) / rate
            sig = np.sign(np.sin(phase)) * 0.35 + np.sin(phase) * 0.45      # ton aspru, bine audibil
            fade = np.minimum(1, np.minimum(t, seconds - t) / 0.05)
            pcm = (sig * fade * 32767 * 0.9).astype(np.int16)
            with wave.open(path, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(pcm.tobytes())
        log.info("🚨 Sirenă %.1f s", seconds)
        with self.lock:
            try:
                subprocess.run(["pw-play", path], env=ENV, timeout=seconds + 5, capture_output=True)
            except Exception as e:
                log.warning("Sirena nu a putut fi redată: %s", e)

    def close(self) -> None:
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.stdin.write('{"cmd": "quit"}\n')
                self.proc.stdin.flush()
                self.proc.wait(3)
            except Exception:
                self.proc.kill()


# ============================== Microfon + VAD ==============================
class Recorder:
    """Înregistrează o frază: pornește la voce, se oprește după `silence_s` de liniște."""

    def record_utterance(self, max_wait_s: float = 6.0, max_len_s: float = 6.0, silence_s: float = 1.2,
                         stop_event: threading.Event | None = None) -> bytes:
        proc = subprocess.Popen(["pw-record", "--rate", str(RATE), "--channels", "1", "--format", "s16", "-"],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=ENV)
        try:
            noise, speech, started, quiet, t0 = [], [], False, 0.0, time.time()
            peak_rms = 0.0
            pre = []                                           # 300 ms înainte de start (prima silabă)
            while True:
                if stop_event is not None and stop_event.is_set():
                    return b""
                buf = proc.stdout.read(CHUNK * 2)
                if not buf:
                    return b""
                x = np.frombuffer(buf, np.int16).astype(np.float32)
                rms = float(np.sqrt(np.mean(x ** 2)) + 1)
                if rms < 30:                                   # pw-record dă ~0.5 s de zerouri la pornire:
                    continue                                   # nu e zgomot real, nu-l folosim pentru prag
                if len(noise) < 5:                             # primele 0.5 s reale: nivelul de zgomot
                    noise.append(rms)
                    continue
                floor = float(np.median(noise))
                # histerezis: prag mare ca să ÎNCEAPĂ fraza, mai mic ca să CONTINUE (pauze între cuvinte)
                is_voice = rms > (max(floor * 1.4, 1000) if started else max(floor * 1.9, 1300))
                peak_rms = max(peak_rms, rms)
                if not started:
                    pre = (pre + [buf])[-3:]
                    if is_voice:
                        started, speech, quiet = True, pre[:], 0.0
                    else:
                        noise = (noise + [rms])[-30:]          # zgomotul se actualizează cât timp e liniște
                        if time.time() - t0 > max_wait_s:
                            log.info("🎤 nicio frază (zgomot %.0f, prag %.0f, maxim %.0f)",
                                     floor, max(floor * 1.9, 1300), peak_rms)
                            return b""
                    continue
                speech.append(buf)
                quiet = 0.0 if is_voice else quiet + 0.1
                if quiet >= silence_s or len(speech) * 0.1 >= max_len_s:
                    log.info("🎤 frază %.1f s (zgomot %.0f, maxim %.0f)", len(speech) * 0.1, floor, peak_rms)
                    return b"".join(speech)
        finally:
            proc.terminate()
            try:
                proc.wait(2)
            except subprocess.TimeoutExpired:
                proc.kill()


# ============================== STT pe NPU ==============================
class SttBusy(RuntimeError):
    """Serviciul STT are deja o sesiune (de obicei AMI)."""


def ami_running() -> bool:
    try:
        r = subprocess.run(["systemctl", "--user", "is-active", "ami.service"], capture_output=True,
                           text=True, timeout=3, env=ENV)
        return r.stdout.strip() in ("active", "activating", "reloading")
    except Exception:
        return True          # dacă nu putem verifica, presupunem că rulează (nu-i stricăm sesiunea)


_PRIME_RE = re.compile(r"^\W*bun[ăaâ]?\W*ziu[aă]?\b\W*", re.IGNORECASE)


class NpuSTT:
    def __init__(self, host: str = "127.0.0.1", port: int = 8095, model: str = "whisper-large-v3-turbo-quantized"):
        self.base = f"http://{host}:{port}/audio-analytics/v1/api"
        self.ws_url = f"ws://{host}:{port}/stream"
        self.model = model
        self._prime = b""
        # Amorsa („Bună ziua.”) ajută pe audio curat, dar cu microfonul HAT (vorbire mai încetă + zgomot)
        # Whisper transcrie doar amorsa și ignoră restul => dezactivată. Limba e cerută explicit („ro”).
        if USE_PRIME and os.path.exists(PRIME_WAV):
            with wave.open(PRIME_WAV) as w:
                if w.getframerate() == RATE and w.getnchannels() == 1:
                    self._prime = w.readframes(w.getnframes()) + self._noise(0.25)

    @staticmethod
    def _noise(seconds: float) -> bytes:
        n = int(seconds * RATE)
        return (np.random.default_rng().normal(0, 0.002, n).clip(-1, 1) * 32767).astype(np.int16).tobytes()

    @staticmethod
    async def _drain(ws) -> None:
        try:
            async for _ in ws:
                pass
        except Exception:
            pass

    def transcribe(self, pcm16k: bytes, timeout: float = 14.0) -> str:
        """Transcrie o frază (PCM s16le mono 16 kHz). Deschide o sesiune scurtă și o închide la final.
        Termenul e intern (bucla de citire se oprește singură), ca sesiunea să fie mereu închisă."""
        if not pcm16k:
            return ""
        # vorbirea de la microfon e mult mai încetă decât amorsa: o aducem la un nivel comparabil (max ×8)
        x = np.frombuffer(pcm16k, np.int16).astype(np.float32)
        peak = float(np.abs(x).max()) if x.size else 0.0
        if 0 < peak < 16000:
            pcm16k = np.clip(x * min(16000 / peak, 8.0), -32767, 32767).astype(np.int16).tobytes()
        return asyncio.run(self._run(pcm16k, time.monotonic() + timeout))

    async def _run(self, pcm: bytes, end: float) -> str:
        params = [{"key": "sampling_rate", "value": "16000"}, {"key": "channels", "value": "1"},
                  {"key": "format", "value": "pcm_s16le"}, {"key": "vad", "value": "60000"}]
        async with httpx.AsyncClient(timeout=30) as http:
            r = await http.post(f"{self.base}/transcriptions/create", json={
                "model": self.model, "stream": True, "translate": False, "language": "ro",
                "keep_alive": False, "parameters": json.dumps(params)})
            if r.status_code == 409 or (r.status_code == 400 and "already active" in r.text):
                # Sesiune rămasă deschisă (keep_alive) de AMI. O închidem DOAR dacă AMI e oprit;
                # dacă AMI rulează, sesiunea e a lui și o lăsăm în pace.
                stale = (r.json().get("error") or {}).get("sessions") or [] if r.status_code == 409 else []
                if not stale or ami_running():
                    raise SttBusy("Serviciul STT e ocupat (AMI rulează)")
                for old in stale:
                    log.info("Închid sesiunea STT orfană %s (AMI e oprit)", old[:8])
                    await http.post(f"{self.base}/transcriptions/close", json={"session_id": old})
                r = await http.post(f"{self.base}/transcriptions/create", json={
                    "model": self.model, "stream": True, "translate": False, "language": "ro",
                    "keep_alive": False, "parameters": json.dumps(params)})
                if r.status_code in (400, 409):
                    raise SttBusy("Serviciul STT e încă ocupat: " + r.text[:120])
            r.raise_for_status()
            sid = r.json()["session_id"]
            texts: list[str] = []
            try:
                async with websockets.connect(self.ws_url) as wws, websockets.connect(self.ws_url) as rws:
                    for ws in (wws, rws):
                        await asyncio.wait_for(ws.recv(), 10)          # connection_established
                    audio = self._noise(0.3) + self._prime + pcm + self._noise(0.3)
                    for i in range(0, len(audio), 3200):
                        await wws.send(json.dumps({
                            "message_type": "transcriptions_session_audio", "message_source": "audio_analytics_api",
                            "session_id": sid, "type": "input_audio",
                            "data": base64.b64encode(audio[i:i + 3200]).decode()}))
                    # Motorul preia audio asincron: un flush trimis imediat decodează doar ce a apucat să
                    # primească (de obicei amorsa). Așteptăm puțin, apoi dăm flush din nou după fiecare
                    # segment primit, până nu mai vine text nou.
                    drain = asyncio.create_task(self._drain(wws))
                    await asyncio.sleep(0.4)
                    await http.post(f"{self.base}/transcriptions/flush", json={"session_id": sid})
                    flushes, new_text = 1, False
                    deadline = min(end, time.monotonic() + 9)
                    while time.monotonic() < deadline:
                        try:
                            d = json.loads(await asyncio.wait_for(rws.recv(), 1.0))
                        except asyncio.TimeoutError:
                            if new_text and flushes < 4:          # a venit un segment: poate mai e ceva
                                await http.post(f"{self.base}/transcriptions/flush", json={"session_id": sid})
                                flushes, new_text = flushes + 1, False
                                continue
                            if texts:
                                break
                            continue
                        typ = d.get("type") or d.get("message_type")
                        log.debug("STT eveniment: %s %r", typ, (d.get("text") or "")[:80])
                        t = (d.get("text") or "").strip()
                        if typ in ("transcript.text.delta", "transcript.text.done") and t:
                            if not texts or t != texts[-1].strip():
                                texts.append(t)
                                new_text = True
                    drain.cancel()
            finally:
                try:
                    await http.post(f"{self.base}/transcriptions/close", json={"session_id": sid})
                except Exception:
                    pass
        text = " ".join(texts).strip()
        return _PRIME_RE.sub("", text, count=1).strip() if self._prime else text


# ============================== Înțelegerea răspunsului ==============================
def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z ]+", " ", s).strip()


_FILLER_RE = re.compile(r"\b(ma numesc|numele meu este|numele meu e|numele meu|eu sunt|sunt|ma cheama|"
                        r"buna ziua|buna|salut|da|pe|numele|este|domnul|doamna|domnisoara)\b")
CARD_WORDS = ("card", "cardul", "nfc", "bratara", "bratar", "breloc", "ecuson", "scanez", "scanare", "scanati")


@dataclass
class Intent:
    kind: str            # "card" | "name" | "unknown"
    name: str | None = None
    score: float = 0.0
    heard: str = ""


def _phon(w: str) -> str:
    """Cheie fonetică pentru nume românești transcrise de Whisper cu ortografie străină:
    „Gianlu Iwan” ≈ „Jianu Ioan”, „Yoan” ≈ „Ioan”, „Mihaiu” ≈ „Mihai”."""
    w = re.sub(r"g(?=[ie])", "j", w)          # gi/ge -> j (Gianu = Jianu)
    w = re.sub(r"dj|dg", "j", w)
    for a, b in (("ph", "f"), ("th", "t"), ("sh", "s"), ("ch", "c"), ("ck", "c"), ("k", "c"), ("q", "c"),
                 ("tz", "t"), ("w", "u"), ("y", "i"), ("o", "u")):
        w = w.replace(a, b)
    return re.sub(r"(.)\1+", r"\1", w)        # litere dublate


def _word_score(a: str, b: str) -> float:
    return max(fuzz.ratio(a, b), fuzz.ratio(_phon(a), _phon(b)))


def understand(text: str, guest_names: list[str], min_score: float = 80.0) -> Intent:
    t = _norm(text)
    if not t:
        return Intent("unknown", heard=text)
    if any(w in t.split() for w in CARD_WORDS):
        return Intent("card", heard=text)
    choices = {_norm(n): n for n in guest_names}
    core = _FILLER_RE.sub(" ", f" {t} ").strip() or t        # fără „mă numesc”, „numele meu este”...
    # 1) pe cuvinte, în orice ordine: „Jianu Ioan” = „Ioan Jianu” = „mă numesc Ioan Jianu”.
    #    FIECARE cuvânt din numele invitatului trebuie auzit (doar „Ioana” sau „Popescu” nu ajung:
    #    altfel un străin ar putea fi înregistrat facial pe locul unui invitat neînregistrat).
    heard_words = core.split()
    best = None
    for key in choices:
        per_word = [max((_word_score(w, h) for h in heard_words), default=0) for w in key.split()]
        sc = sum(per_word) / len(per_word)
        if min(per_word) >= 85 and (best is None or sc > best[1]):
            best = (key, sc)
    if best and best[1] >= min_score:
        return Intent("name", name=choices[best[0]], score=float(best[1]), heard=text)
    # 2) fără spații, pentru nume despărțite greșit de STT: „și Ianu Ioan” -> „siianuioan” ≈ „jianuioan”
    #    (ambele ordini ale numelui; prag mai strict, numele întregi au de obicei 9+ litere)
    flat = core.replace(" ", "")
    best2, score2 = None, 0.0
    for key in choices:
        words = key.split()
        for variant in {"".join(words), "".join(reversed(words))}:
            if len(variant) < 7:
                continue
            sc = fuzz.ratio(flat, variant) if len(flat) <= len(variant) + 3 else fuzz.partial_ratio(flat, variant)
            if sc > score2:
                best2, score2 = key, sc
    if best2 and score2 >= max(min_score, 92.0):
        return Intent("name", name=choices[best2], score=float(score2), heard=text)
    top = max(float(best[1]) if best else 0.0, score2)
    return Intent("unknown", score=top, heard=text)


class VoiceIO:
    """Fațada folosită de poartă."""

    def __init__(self):
        self.speaker = Speaker()
        self.recorder = Recorder()
        self.stt = NpuSTT()
        self.stt_disabled_reason: str | None = None

    def say(self, text: str) -> None:
        self.speaker.say(text)

    def listen(self, max_wait_s: float = 6.0, stop_event: threading.Event | None = None,
               on_speech=None) -> str:
        """Ascultă o frază și o transcrie. Întoarce "" dacă nu s-a vorbit / STT indisponibil.
        on_speech() e apelat când s-a înregistrat o frază și începe transcrierea (durează câteva secunde)."""
        if self.stt_disabled_reason:
            if stop_event:
                stop_event.wait(max_wait_s)
            return ""
        pcm = self.recorder.record_utterance(max_wait_s=max_wait_s, stop_event=stop_event)
        if not pcm:
            return ""
        if on_speech:
            on_speech()
        try:
            text = self.stt.transcribe(pcm)
            log.info("🎤 am auzit: %r", text)
            return text
        except SttBusy as e:
            self.stt_disabled_reason = str(e)
            log.warning("%s — continui doar cu NFC", e)
        except Exception as e:
            log.warning("STT eșuat: %s", e)
        return ""

    def close(self):
        self.speaker.close()
