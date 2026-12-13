# FacePass: predare pentru partea de bază de date (poarta cu cameră reală)

> Text primit de la colegul care a construit poarta fizică. E păstrat aici ca referință pentru integrarea cu site-ul.

Stare la 2026-12-12. Proiect: `~/facepass` pe un **Arduino VENTUNO Q** (Ubuntu ARM64, hostname `ami`).
Python venv: `~/facepass/venv`. Pornirea porții: `~/facepass/venv/bin/python -u gate_interactive.py --trigger camera --preview-port 8080`.

## 1. Ce face sistemul acum

Poarta de acces pentru un spectacol se bazează pe recunoaștere facială, cu cardul NFC ca rezervă. Nu folosește microfon sau voce de la participant: poarta doar vorbește pe difuzor.

1. **La pornirea porții, toate fețele salvate se șterg** (`wipe_faces()`, eveniment `FACES_WIPED`). Rămân lista de invitați, biletele și UID-urile cardurilor. Opțiunea `--keep-faces` dezactivează ștergerea.
2. Camera detectează o persoană la mai puțin de 1,2 m. Urmează **captura facială cu liveness 3D** (Astra S, RGB + depth), apoi un **embedding SFace de 128 de valori float32**.
3. Dacă nu există nicio față înregistrată, poarta cere direct cardul.
4. Altfel urmează **identificarea 1:N**: similaritate cosinus față de toți participanții `ENROLLED`.
   - Persoana e recunoscută dacă `best >= FACE_THRESHOLD (0.60)` și `best - second >= 0.08`.
   - Dacă e recunoscută: „Bine ați venit, <nume>!”, ecran verde, bariera se ridică, `ACCESS_GRANTED` (method `FACE`).
   - Dacă nu e recunoscută, poarta cere cardul RC522:
     - card necunoscut → `NOT_FOUND`;
     - bilet invalid → `TICKET_INVALID`;
     - participant fără față → înregistrare (`ENROLLED`, method `NFC`);
     - participant cu față → verificare 1:1, cu rezultatul `ACCESS_GRANTED`, `FRAUD_FACE_MISMATCH` (sub 0.50) sau `VERIFY_INCONCLUSIVE`.
5. Poză sau ecran în fața camerei → `FRAUD_SPOOF` / `FRAUD_SPOOF_ENROLL`.
6. Niciun card în 15 s → `UNKNOWN_FACE_NO_CARD`. Liveness eșuat de două ori → `IDENTIFY_FAILED`.

**Rezultate reale de test:**
- similaritatea pentru aceeași persoană: 0.69–0.94;
- liveness funcționează la 50–66 cm, cu privirea drept în cameră;
- sub aproximativ 50 cm, senzorul de adâncime nu are date.

## 2. Schema actuală (`backend/db.py`, SQLAlchemy 2.0, SQLite)

`DATABASE_URL` vine din `.env`; implicit e `sqlite:////home/arduino/facepass/facepass.db`. Tabelele se creează prin `init_db()` (`create_all`). Nu există migrări (Alembic).

### Tabelul `participants`

| coloană | tip | note |
|---|---|---|
| id | int PK | |
| full_name | str(120) unique, index | „Nume Prenume”, ex. „Jianu Ioan” |
| ticket_code | str(40) unique | |
| ticket_valid | bool | false → `TICKET_INVALID` la poartă |
| nfc_uid | str(32) unique, nullable | hex, ex. `537CDF26`; se învață automat la prima scanare dacă e NULL și nu e folosit de altcineva |
| nfc_text | str(120) nullable | textul NDEF scris pe card |
| face_status | enum `NOT_ENROLLED` / `ENROLLED` | |
| face_template | bytes nullable | `Fernet(float32[128])`; cheia `FERNET_KEY` e în `.env` (secretă, nu se pune în cod) |
| face_enrolled_at | datetime tz nullable | |
| face_consent | bool | true la înregistrare (informarea vocală e rostită înainte de captură) |
| created_at | datetime tz | |

### Tabelul `digital_passes`

Pentru aplicația mobilă; încă nu e folosit de poartă.

`participant_id` FK, `token_id` unique, `status` `ACTIVE` / `EXPIRED` / `REVOKED`, `created_at`, `expires_at` (+24 h), proprietatea `effective_status`.

### Tabelul `audit_logs`

- Coloane: `ts`, `event`, `method`, `claimed_name`, `participant_id` FK nullable, `similarity` float, `details` JSON.
- `details` conține statisticile de liveness și `uncertain_why`.
- Valorile pentru `method`: `FACE`, `NFC`, `SYSTEM`, `API`. `VOICE` apare doar în rândurile vechi.
- Evenimentele scrise de poartă:
  - `ACCESS_GRANTED`, `ENROLLED`, `ENROLL_FAILED`;
  - `IDENTIFY_FAILED`, `VERIFY_INCONCLUSIVE`;
  - `NOT_FOUND`, `TICKET_INVALID`, `UNKNOWN_FACE_NO_CARD`;
  - `FRAUD_SPOOF`, `FRAUD_SPOOF_ENROLL`, `FRAUD_FACE_MISMATCH`;
  - `FACES_WIPED`;
  - istorice: `ENROLL_NEEDS_CARD`, `CARD_NAME_MISMATCH`.

**Date de test:** 11 participanți (`scripts/seed_data.py`). „Jianu Ioan” are cardul NFC `537CDF26`.

## 3. Ce folosește poarta din baza de date (contract de păstrat)

Fișierul: `gate_interactive.py`.

- **Folosește:** `SessionLocal`, `init_db()`, `audit(session, event, **kw)`, `Participant`, `FaceStatus`, `utcnow`.
- **Interogări:**
  - toți participanții cu `face_status == ENROLLED` și `face_template IS NOT NULL`, pentru identificarea 1:N (decriptare la fiecare interacțiune);
  - căutare după `nfc_uid`;
  - căutare după `full_name` exact, apoi fuzzy (`token_set_ratio >= 90`) pe lista de nume, folosind textul NDEF de pe card.
- **Scrieri:**
  - `face_template` / `face_status` / `face_enrolled_at` / `face_consent` la înregistrare;
  - `nfc_uid` la prima scanare;
  - resetarea acestor câmpuri la pornire.
- **Criptare:** `backend/services/crypto.py` (`encrypt_embedding` / `decrypt_embedding`, Fernet). Șablonul nu se stochează niciodată necriptat.
- **Ștergere manuală sau programată:** `scripts/purge_biometrics.py --yes`.

> Dacă schimbi numele sau tipurile coloanelor, actualizează în același timp `gate_interactive.py`, `scripts/*.py` și backend-ul.

## 4. Restul sistemului (context)

- `backend/services/`:
  - `face_engine.py`: YuNet + SFace (OpenCV);
  - `liveness.py`: relieful nasului, plan RMS, acoperirea depth; agregare de minimum 6 cadre LIVE din 10 consecutive;
  - `face_capture.py`;
  - `astra_camera.py`: OpenNI2 cu patch. **Nu rula `pip install --upgrade openni`**;
  - `nfc_rc522.py`: citire prin MCU;
  - `hardware_io.py`: REST către MCU, pe portul 7000;
  - `voice_io.py`: Piper TTS și volum maxim pe HAT; STT nu e folosit;
  - `preview_server.py`: pagină live pe portul 8080.
- **MCU:** aplicația App Lab `~/ArduinoApps/facepass-hw` (RC522, ecran ST7789, LED verde/roșu, servo pentru barieră).
  API: `/api/state/{idle|scanning|success|fraud|error}?text=`, `/api/nfc/last`, `/api/health`.
- **Deciziile utilizatorului:**
  - fără buzzer, fără cod QR, fără voce sau microfon;
  - fața se recunoaște fără card după prima înregistrare;
  - fețele se șterg la fiecare pornire a proiectului.

## 5. Ce rămâne deschis (posibil de făcut pe partea de bază de date)

- Endpoint-uri FastAPI pentru Digital Pass (`backend/routers/` e gol).
- Migrări (Alembic) în loc de `create_all`.
- Importul invitaților și al biletelor dintr-un CSV sau din sistemul de ticketing; eventual `ticket_valid` pe zi sau pe spectacol.
- Anti-passback: aceeași persoană să nu poată intra de două ori fără să iasă. Acum poarta are doar o pauză de 8 s după acces.
- Retenția jurnalului de audit și un raport de intrări și fraude pentru organizatori.
- Cache pentru șabloanele decriptate, dacă numărul de participanți crește (acum se decriptează toate la fiecare identificare).
