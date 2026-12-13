# FacePass — decizii și pașii următori

## Decizii hardware/software (2026-12-12)

* **Camera**: Orbbec Astra S prin OpenNI2 (Orbbec arm64). RGB și Depth vin AMBELE prin OpenNI2
  (nu există UVC). Depth înregistrat pe RGB (registration hardware).
* **Detecție/recunoaștere**: YuNet 2023mar + SFace 2021dec (OpenCV Zoo). YuNet rulează prin
  `cv2.dnn` cu decodare proprie, pentru că OpenCV 4.6 din apt nu suportă 2023mar în `FaceDetectorYN`.
* **Anti-fraudă 3D**: relieful nasului față de planul feței, abaterea RMS de la plan, acoperirea depth
  și mărimea fizică a feței (`backend/services/liveness.py`). Pragurile se calibrează cu `scripts/face_test.py`.
* **NFC**: RFID-RC522 pe SPI-ul MCU (header Arduino), citire MIFARE Classic 1K + NDEF Text.
  RC522 NU citește telefoane (HCE / ISO 14443-4). `NfcReader` acceptă card real și simulare.
* **Voce**: Piper `ro_RO-mihai-medium` (TTS) + Whisper large-v3-turbo pe NPU (STT, serviciul `ami-stt`).
  Serviciul STT are o singură sesiune: când rulează AMI (`ami.service`), poarta funcționează doar cu NFC.
* **LED-uri / barieră servo / display ST7789 / RC522**: aplicația App Lab `~/ArduinoApps/facepass-hw` (sketch + REST pe :7000). Fără buzzer (decizie 2026-12-12).

## Digital Pass (pasul backend)

* Tabel `digital_passes` (gata în `backend/db.py`): `status` ACTIVE / EXPIRED / REVOKED,
  `expires_at = created_at + 24h`.
* **Fără cod QR** (decizie 2026-12-12): la poartă identificarea se face prin card/brățară MIFARE
  sau prin numele rostit, apoi verificare facială 3D. Digital Pass-ul din aplicație arată
  valabilitatea (24 h) și starea, și permite gestionarea brățării/cardului și a acordului facial.
* Endpoint-uri FastAPI: emitere/revocare pass, stare pass, asociere UID brățară, acord facial
  (consimțământ / ștergere șablon).

## Aplicația participantului (pasul frontend)

* React + Vite într-un singur cod sursă, împachetat cu **Capacitor** → APK Android de debug.
* Ecrane: Digital Pass (valabilitate 24 h, stare), brățara/cardul meu, acordul facial (activare / retragere).
* Necesar pe placă pentru build: Node.js + JDK 17 + Android SDK (cmdline-tools). Pe rețeaua actuală
  (~5–150 KB/s) descărcarea Android SDK (~1 GB) durează ore; varianta mai rapidă e build-ul APK pe Mac.
