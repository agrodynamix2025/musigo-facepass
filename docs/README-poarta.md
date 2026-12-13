# FacePass — poarta cu recunoaștere facială 3D (Arduino VENTUNO Q)

Hardware: Orbbec Astra S (RGB + Depth), RFID-RC522 (SPI, pe MCU), WM8960 Audio HAT,
LED verde/roșu + buzzer pe header-ul Arduino. Schema de conectare: [docs/PINOUT.md](docs/PINOUT.md).

## Structură

```
facepass/
├── gate_interactive.py        # poarta interactivă (fluxul complet)
├── backend/
│   ├── config.py              # setări din .env
│   ├── db.py                  # SQLAlchemy: participants, digital_passes, audit_logs
│   └── services/
│       ├── astra_camera.py    # Astra S: RGB + depth înregistrat (OpenNI2)
│       ├── face_engine.py     # YuNet (decodare proprie pt. OpenCV 4.6) + SFace
│       ├── liveness.py        # anti-fraudă 3D pe harta de adâncime
│       ├── face_capture.py    # captură multi-cadru -> verdict + embedding
│       ├── crypto.py          # Fernet pentru șabloanele faciale
│       ├── nfc_rc522.py       # NfcReader: RC522 (NDEF Text) + simulare
│       ├── voice_io.py        # TTS Piper + STT Whisper NPU + potrivire nume
│       ├── tts_worker.py      # worker Piper (rulează în venv-ul AMI)
│       └── hardware_io.py     # LED/buzzer prin app App Lab facepass-hw
├── scripts/                   # face_test, seed_data, purge_biometrics, gate_selftest, download_*
├── models/                    # yunet.onnx, sface.onnx
└── docs/                      # PINOUT.md, ROADMAP.md
~/ArduinoApps/facepass-hw/     # app App Lab: sketch MCU (LED, buzzer, RC522) + REST :7000
```

## Pornire

```bash
cd ~/facepass
./venv/bin/python scripts/seed_data.py                 # lista de invitați
./venv/bin/python scripts/face_test.py                 # test cameră + liveness 3D
arduino-app-cli app start ~/ArduinoApps/facepass-hw    # MCU: LED-uri, buzzer, RC522 (oprește app-ul curent!)
./venv/bin/python gate_interactive.py                  # poarta (comenzi test: 'nfc Jianu Ioan', 'spun Jianu Ioan')
./venv/bin/python scripts/purge_biometrics.py --yes    # la finalul spectacolului
```

⚠️ Nu rula `pip install --upgrade openni`: wrapper-ul din `venv` e patch-uit pentru Orbbec
(`OniDeviceInfo` cu `serialNumber`). Fără patch, driverul corupe memoria.
