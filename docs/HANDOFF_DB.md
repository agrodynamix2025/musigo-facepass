# FacePass: predare pentru partea de bază de date

Stare la 2026-12-12. Proiect: `~/facepass` pe un Arduino VENTUNO Q (Ubuntu ARM64, hostname `ami`).
Python venv: `~/facepass/venv`. Pornire poartă: `~/facepass/venv/bin/python -u gate_interactive.py --trigger camera --preview-port 8080`.

## 1. Ce face sistemul acum

Poarta de acces pentru un spectacol se bazează pe recunoaștere facială, cu cardul NFC ca rezervă. **Fără microfon sau voce**: poarta doar vorbește pe difuzor.

1. La **pornirea porții**, toate fețele salvate se **șterg** (`wipe_faces()`, eveniment `FACES_WIPED`). Rămân lista de invitați, biletele și UID-urile cardurilor. `--keep-faces` dezactivează ștergerea.
2. Camera detectează o persoană la mai puțin de 1,2 m. Urmează captura facială cu liveness 3D (Astra S, RGB + depth), apoi embedding SFace de 128 de valori float32.
3. Dacă **nu există nicio față înregistrată**, poarta cere direct cardul.
4. Altfel urmează **identificarea 1:N**: cosinus față de toți participanții `ENROLLED`.
   - Recunoaștere dacă `best ≥ FACE_THRESHOLD (0.60)` și `best − second ≥ 0.08`.
   - Dacă e recunoscut: „Bine ați venit, <nume>!”, ecran verde, bariera se ridică, `ACCESS_GRANTED` (method `FACE`).
   - Dacă nu e recunoscut: cere cardul RC522, apoi:
     - card necunoscut → `NOT_FOUND`;
     - bilet invalid → `TICKET_INVALID`;
     - participant fără față → **înregistrare** (`ENROLLED`, method `NFC`);
     - participant cu față → **verificare 1:1**: `ACCESS_GRANTED`, `FRAUD_FACE_MISMATCH` (sub 0.50) sau `VERIFY_INCONCLUSIVE`.
5. Poză sau ecran → `FRAUD_SPOOF` / `FRAUD_SPOOF_ENROLL`.
6. Fără card în 15 s → `UNKNOWN_FACE_NO_CARD`. Liveness eșuat de două ori → `IDENTIFY_FAILED`.

Rezultate reale de test:
- similaritate la aceeași persoană: 0.69–0.94;
- liveness la 50–66 cm, cu privirea drept în cameră;
- sub ~50 cm senzorul de adâncime nu are date.

## 2. Schema actuală (`backend/db.py`, SQLAlchemy 2.0, SQLite)

`DATABASE_URL` vine din `.env`, implicit `sqlite:////home/arduino/facepass/facepass.db`. Tabelele se creează prin `init_db()` (`create_all`). **Nu există migrări** (Alembic).

**participants**
| coloană | tip | note |
|---|---|---|
| id | int PK | |
| full_name | str(120) unique, index | format „Nume Prenume”, ex. „Jianu Ioan” |
| ticket_code | str(40) unique | |
| ticket_valid | bool | `false` → `TICKET_INVALID` la poartă |
| nfc_uid | str(32) unique, nullable | hex, ex. `537CDF26`; **învățat automat** la prima scanare dacă e NULL și nefolosit de altcineva |
| nfc_text | str(120) nullable | textul NDEF scris pe card |
| face_status | enum `NOT_ENROLLED` / `ENROLLED` | |
| face_template | bytes nullable | **Fernet(float32[128])**; cheia `FERNET_KEY` e în `.env` (secret, nu se pune în cod) |
| face_enrolled_at | datetime tz nullable | |
| face_consent | bool | `true` la înregistrare (informarea vocală e rostită înainte de captură) |
| created_at | datetime tz | |

**digital_passes** (pentru aplicația mobilă, încă nefolosit de poartă): `participant_id` FK, `token_id` unique, `status` `ACTIVE` / `EXPIRED` / `REVOKED`, `created_at`, `expires_at` (+24 h), proprietatea `effective_status`.

**audit_logs**:
- coloane: `ts`, `event`, `method`, `claimed_name`, `participant_id` FK nullable, `similarity` float, `details` JSON;
- `details` conține statisticile de liveness și `uncertain_why`.

- Valori `method`: `FACE`, `NFC`, `SYSTEM`, `API`. `VOICE` apare doar în rândurile vechi.
- Evenimente scrise de poartă:
  - `ACCESS_GRANTED`, `ENROLLED`, `ENROLL_FAILED`;
  - `IDENTIFY_FAILED`, `VERIFY_INCONCLUSIVE`;
  - `NOT_FOUND`, `TICKET_INVALID`, `UNKNOWN_FACE_NO_CARD`;
  - `FRAUD_SPOOF`, `FRAUD_SPOOF_ENROLL`, `FRAUD_FACE_MISMATCH`;
  - `FACES_WIPED`.
  - Istorice: `ENROLL_NEEDS_CARD`, `CARD_NAME_MISMATCH`.

Date acum: 11 participanți de test (`scripts/seed_data.py`). „Jianu Ioan” are cardul NFC `537CDF26`.

## 3. Ce folosește poarta din DB (contract de păstrat)

Fișier: `gate_interactive.py`.
- `SessionLocal`, `init_db()`, `audit(session, event, **kw)`; `Participant`, `FaceStatus`, `utcnow`.
- Interogări:
  - toți participanții cu `face_status == ENROLLED` și `face_template IS NOT NULL` (identificare 1:N, decriptare la fiecare interacțiune);
  - căutare după `nfc_uid`;
  - căutare după `full_name` exact, apoi fuzzy `token_set_ratio ≥ 90` pe lista de nume (textul NDEF de pe card).
- Scrieri:
  - `face_template` / `face_status` / `face_enrolled_at` / `face_consent` la înregistrare;
  - `nfc_uid` la prima scanare;
  - reset al acestor câmpuri la pornire.
- Criptare: `backend/services/crypto.py` (`encrypt_embedding` / `decrypt_embedding`, Fernet). Șablonul nu se stochează niciodată necriptat.
- Ștergere manuală sau programată: `scripts/purge_biometrics.py --yes`.

Dacă schimbi numele sau tipurile de coloane, `gate_interactive.py`, `scripts/*.py` și `backend/tests` trebuie actualizate în același timp.

## 4. Restul sistemului (context, nu trebuie modificat pentru DB)

- `backend/services/`:
  - `face_engine.py`: YuNet + SFace (OpenCV);
  - `liveness.py`: relief nas, plan RMS, acoperire depth; agregare de minimum 6 LIVE în 10 cadre consecutive;
  - `face_capture.py`;
  - `astra_camera.py`: OpenNI2 cu patch; **nu rula `pip install --upgrade openni`**;
  - `nfc_rc522.py`: citire prin MCU;
  - `hardware_io.py`: REST către MCU, :7000;
  - `voice_io.py`: Piper TTS + volum maxim HAT; STT neutilizat;
  - `preview_server.py`: pagină live pe :8080.
- MCU: aplicația App Lab `~/ArduinoApps/facepass-hw` (RC522, ecran ST7789, LED verde/roșu, servo barieră). API: `/api/state/{idle|scanning|success|fraud|error}?text=`, `/api/nfc/last`, `/api/health`.
- Decizii ale utilizatorului:
  - fără buzzer, fără cod QR, fără voce/microfon;
  - fața se recunoaște fără card după prima înregistrare;
  - fețele se șterg la fiecare pornire a proiectului.

## 5. Ce rămâne deschis (posibil de făcut pe partea de DB)

- Endpoint-uri FastAPI pentru Digital Pass. `backend/routers/` e gol.
- Migrări (Alembic) în loc de `create_all`.
- Import invitați/bilete dintr-un CSV sau din sistemul de ticketing; eventual `ticket_valid` per zi sau per spectacol.
- Anti-passback: aceeași persoană nu are voie să intre de două ori fără să iasă. Poarta are doar o pauză de 8 s după acces.
- Retenția jurnalului de audit și raport de intrări / fraude pentru organizatori.
- Cache pentru șabloanele decriptate dacă numărul de participanți crește (acum se decriptează toate la fiecare identificare).
