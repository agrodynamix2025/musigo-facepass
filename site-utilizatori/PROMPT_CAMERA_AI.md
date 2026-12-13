# Prompt pentru Claude: de la cameră simulată la camera AI reală (FacePass)

> Copiază tot ce urmează sub linie într-o conversație nouă cu Claude (Claude Code), deschisă în folderul acestui proiect.
> Claude trebuie să aibă acces și la codul porții de pe Arduino VENTUNO Q (`~/facepass`), sau măcar la fișierele ei.

---

Ești arhitect software senior și inginer de computer vision. Lucrăm la **FacePass**, identitatea digitală a unui festival: un singur cont per participant, folosit la intrare, la plată și la chioșc, cu fața (doar cu acord) sau cu codul QR / cardul NFC. Răspunde în **română**; codul, numele de variabile și comentariile scurte sunt în engleză. Lucrează **în pași mici**. La fiecare pas spui ce construiești și de ce, dai cod complet și comenzile exacte, explici cum testez și ce trebuie să văd. Nu treci la pasul următor până nu confirm că cel curent merge.

## 1. Ce există deja (citește înainte să scrii cod)

Există **două părți construite separat**, pe care trebuie să le unim:

**A. Site-ul** (acest repository). Citește, în ordine:
- `README.md`: funcțiile site-ului, pornirea, Firebase.
- `FIREBASE.md` și `firestore.rules`: modelul de date și regulile de securitate.
- `docs/FACEPASS_SPEC.md`: specificația produsului (principii obligatorii, GDPR, fluxuri, praguri).
- `src/features/facepass/simulation.ts` (regulile de business), `store.tsx`, `cloud.ts`, `cloud-sync.tsx`, `wallet.ts`, `wallet-service.ts`.
- Paginile `src/routes/intrare.tsx`, `chiosc.tsx`, `plata.tsx`, `aplicatie.tsx`.

Stack: React 19 + TypeScript + TanStack Start, **Firebase Auth** (Google + e-mail) și **Firestore** (proiectul `hackstage-b846e`). Firestore are colecțiile `participants/{uid}` (+ subcolecțiile `transactions` și `entries`) și `face_templates/{uid}`, care deocamdată are doar câmpuri goale pentru vector.
**Recunoașterea facială din site e SIMULATĂ:** operatorul alege persoana dintr-un panou „Control simulare”, iar `CameraPanel` din `src/components/facepass/shared.tsx` e doar o animație.

**B. Poarta fizică** pe **Arduino VENTUNO Q** (Ubuntu ARM64, `~/facepass`, Python venv). Citește `docs/poarta-arduino-predare.md`. Pe scurt:
- **Camera:** Orbbec **Astra S** (RGB + depth), cu detecție la mai puțin de 1,2 m.
- **Motorul facial:** YuNet + **SFace**, embedding de 128 de valori float32.
- **Liveness 3D:** minimum 6 cadre LIVE din 10 consecutive.
- **Praguri calibrate:** `T = 0.60`, marjă `0.08`, iar la 1:1 sub `0.50` rezultatul e `FRAUD_FACE_MISMATCH`.
- **NFC:** RC522 prin MCU (REST pe portul 7000), plus ecran, LED-uri și servo pentru barieră.
- **Baza de date:** **SQLite** (SQLAlchemy), cu tabelele `participants`, `audit_logs`, `digital_passes`.
- **Criptarea șabloanelor:** Fernet; cheia `FERNET_KEY` e în `.env`.
- Poarta **șterge toate fețele la fiecare pornire** (`--keep-faces` dezactivează asta).
- **Rezultate măsurate:** aceeași persoană dă 0.69–0.94; liveness merge la 50–66 cm.

## 2. Obiectivul

Înlocuiește simularea din site cu **recunoașterea facială reală** a porții și unifică datele, astfel încât **un participant = un singur `uid` Firebase**, văzut la fel de site și de poartă:
- contul creat pe site apare la poartă;
- intrarea reală la poartă apare live în istoricul din aplicație și respectă anti-passback-ul;
- chioșcul și plata pot identifica persoana din fața camerei reale;
- retragerea acordului din aplicație șterge imediat șablonul de pe dispozitiv.

## 3. Reguli obligatorii (nu se negociază)

1. **Nicio fotografie stocată.** Cadrele se procesează doar în memorie. În afara dispozitivului ies doar rezultate: `uid`, scor, status.
2. **Vectorii feței sunt criptați** (Fernet), cu cheia **doar pe dispozitiv / server** (`.env`). **Nu ajung niciodată în browser** și nu sunt returnați de niciun API.
3. **Fața e opțională.** Fără `face_consent == true` (cu `consent_text_version`) nu se face înrolare. Retragerea acordului **șterge șablonul imediat**.
4. Fața se folosește **doar** pentru intrare, plată și chioșc. Chioșcul pornește camera **doar după START**; poarta poate folosi detecția de prezență.
5. **Nicio plată fără Accept-ul clientului.** Soldul se schimbă **doar prin registrul de tranzacții** (vezi regulile din `firestore.rules`).
6. **Niciun secret în git:** `FERNET_KEY`, JSON-ul *service account* Firebase, cheile de stație. `.env*` și `*.local` sunt ignorate.
7. **Modul demo al site-ului trebuie să meargă în continuare** dacă dispozitivul nu e configurat sau e oprit (fallback la simulare).
8. Pe dispozitiv: **nu rula `pip install --upgrade openni`**. Dacă schimbi schema SQLite, actualizează **în același timp** `gate_interactive.py`, `scripts/*.py` și backend-ul.

## 4. Arhitectura țintă (recomandată)

```
 Astra S (RGB+Depth) ─USB─► VENTUNO Q (Python)
                              ├─ gate_interactive.py   poarta (existentă) — singurul proprietar al camerei
                              ├─ face_service.py        NOU: FastAPI :8000 — /health /identify /enroll /verify /faces/{uid}
                              ├─ firebase_bridge.py     NOU: Firebase Admin SDK — participanți ↓, evenimente ↑
                              └─ facepass.db (SQLite)   cache local + șabloane Fernet (rămân pe dispozitiv)
                                        ▲  Admin SDK (service account, ocolește regulile)
                                        ▼
                     Firebase hackstage-b846e: participants · entries · transactions · face_templates · audit_logs
                                        ▲  onSnapshot (live)
                                        ▼
                     Site: /aplicatie  /intrare (oglindă live a porții)  /chiosc  /plata
                              └─ src/features/facepass/face-client.ts ──LAN──► face_service (doar chioșc/plată)
```

- **Firestore = registrul de participanți și sursa de adevăr pentru cont, bilet, sold, istoric și acord.** SQLite rămâne **cache local** pe dispozitiv, ca poarta să meargă și fără internet, plus locul **șabloanelor criptate**.
- **Vectorii rămân pe dispozitiv** (minimizare GDPR). În `face_templates/{uid}`, serverul scrie doar statusul (`CONFIRMED`), modelul și data. `embedding_encrypted` rămâne `null`, decât dacă echipa decide că mai multe dispozitive au nevoie de aceleași șabloane.
- **Un singur proces deține camera.** Fie `face_service` rulează în același proces cu poarta (thread), fie poarta devine client al serviciului. Cererile de la chioșc și de la plată sunt servite între ciclurile porții, sub un lock.

## 5. Decizii de confirmat cu echipa ÎNAINTE de cod

Prezintă-le pe scurt, cu recomandarea ta, și așteaptă confirmarea.

| # | Decizie | Recomandare |
|---|---|---|
| 1 | Alternativa la față: **card NFC** (poarta) sau **QR** (site); colegul a decis „fără QR” la poartă | Ambele există la nivel de date. La poartă, NFC, pentru că hardware-ul există; în aplicație QR-ul rămâne ca bilet. |
| 2 | Unde se face **înrolarea feței**: la poartă (cu cardul, liveness 3D) sau „selfie de acasă” (acum simulat în site) | **La poartă**. Aplicația doar înregistrează acordul și arată statusul. Simularea selfie-ului se înlocuiește cu mesajul „Înrolarea se face la prima intrare”. |
| 3 | Poarta **șterge fețele la fiecare pornire**, dar site-ul ar arăta „Față activă” fals | La ștergere, puntea pune `face_status = NOT_ENROLLED` în Firestore, marchează `face_templates` ca `EMPTY` și scrie `FACES_WIPED` în audit. Sau rulați demo-ul cu `--keep-faces`. |
| 4 | Formatul **`nfc_uid`**: hex real (`537CDF26`) sau `NFC-12345` (simulat în site) | **Hex real.** Schimbă regex-ul din `firestore.rules` și `newBraceletId`/legarea automată din `participant-doc.ts` + `cloud-sync.tsx` (cu NFC real, UID-ul vine de la cititor). |
| 5 | **Pragurile** | Păstrează valorile calibrate pe hardware: 0.60 / marjă 0.08 / fraudă sub 0.50. Le pui într-un singur loc de configurare. |
| 6 | **Plăți de pe alt dispozitiv** decât al participantului | E nevoie de backend (Faza 4). Regulile de acum permit scrieri doar proprietarului contului. |
| 7 | **Portul 8080** e folosit și de `preview_server.py`, și de serverul de dezvoltare al site-ului | Pe aceeași mașină, mută site-ul (`npx vite dev --host localhost --port 5173`). |

## 6. Plan pe faze (fiecare cu criteriu de acceptare)

### Faza 0: orientare (fără cod)
- Pornește site-ul (vezi `README.md`) și rulează `npx vitest run` și `npx tsc --noEmit`.
- Pe dispozitiv: verifică poarta existentă și `scripts/seed_data.py`.
- Cere acces la proiectul Firebase și un **service account JSON**. Pune-l pe dispozitiv **în afara repository-ului**, cu calea în `.env` (`GOOGLE_APPLICATION_CREDENTIALS`).
- **Acceptare:** site-ul rulează, testele trec, `firebase-admin` se conectează de pe dispozitiv (citește un document de test).

### Faza 1: puntea de date `firebase_bridge.py` (pe dispozitiv)
- `pip install firebase-admin`. Adaugă în SQLite coloana `firebase_uid` (unique), cu migrare. Recomand Alembic, care oricum e pe lista colegului.
- **Firestore → SQLite:** un listener pe `participants` face upsert după `firebase_uid` (mapare în tabelul de mai jos).
  - `face_consent` devine `false` → **șterge imediat șablonul local** și scrie audit.
  - `ticket_status == 'REVOKED'` → `ticket_valid = false`.
- **Poartă → Firestore:** `publish_gate_event(uid, event, method, direction, similarity, details)`:
  - `ACCESS_GRANTED` → document în `participants/{uid}/entries` (`gate`, `direction`, `method` = `face`/`nfc`/`qr`, `result` = `GRANTED`, `created_at` = ora serverului) + actualizarea `inside` (**anti-passback**: poarta refuză `ALREADY_INSIDE` dacă `inside` e deja `true`);
  - toate evenimentele → o colecție nouă **`audit_logs`**, doar pentru server (adaugă în `firestore.rules` `allow read, write: if false`).
- Import: un script care urcă în Firestore cei 11 participanți de test ai colegului, ca poarta și site-ul să aibă același registru.
- **Acceptare:** un cont creat pe site apare în SQLite în maximum 5 s; o intrare reală la poartă apare live în „Aplicația ta → Portofel → Intrări și ieșiri”; a doua intrare fără ieșire e refuzată; retragerea acordului din aplicație șterge șablonul de pe dispozitiv (verifici în SQLite).

### Faza 2: serviciul facial `face_service.py` (FastAPI, pe dispozitiv)
Refolosește `face_engine.py`, `liveness.py`, `face_capture.py` și `astra_camera.py`; nu reimplementa. Contractul:

| Endpoint | Intrare | Răspuns |
|---|---|---|
| `GET /health` | – | `{camera, depth, model:"sface", enrolled:n}` |
| `POST /identify` | `{station_id, purpose:"gate"\|"kiosk"\|"payment"}` | `{status, uid?, name?, similarity?, margin?}` cu `status` ∈ `MATCH`, `UNCERTAIN`, `NO_MATCH`, `NO_FACE`, `SPOOF`, `TOO_CLOSE`, `CAMERA_ERROR` |
| `POST /enroll` | `{uid}` | verifică în Firestore `face_consent` și `consent_text_version` → captură cu liveness → criptează și salvează local → în Firestore (Admin SDK): `face_status = CONFIRMED`, `face_templates/{uid}.status = CONFIRMED`. Răspuns: `{status: ENROLLED\|NO_CONSENT\|SPOOF\|FAILED}` |
| `POST /verify` | `{uid}` | 1:1 → `{status: MATCH\|MISMATCH\|INCONCLUSIVE, similarity}` |
| `DELETE /faces/{uid}` | – | șterge șablonul (apelat și de punte la retragerea acordului) |

- **Securitate:** header `X-Station-Key` (secret în `.env` pe ambele părți), CORS doar pentru originea site-ului, doar în rețeaua locală. Nu returnezi niciodată imagini sau vectori. Înregistrezi în log timpii și scorurile, nu imaginile.
- **Acceptare:** `curl` pe `/identify` dă `MATCH` pentru o persoană înrolată și `SPOOF` pentru o poză pe telefon; `/enroll` refuză fără acord; timpul de răspuns e măsurat și raportat (nu inventa cifre).

### Faza 3: integrarea în site
- Fișier nou `src/features/facepass/face-client.ts`: `faceServiceStatus()`, `identifyFace(purpose, stationId)`, `enrollFace(uid)`, `verifyFace(uid)`. Configurarea se face prin `VITE_FACE_API_URL` și `VITE_FACE_STATION_KEY` în `.env.local`. **Dacă lipsesc, rămâne simularea de acum.**
- Înlocuiește punctele de simulare (păstrează regulile din `simulation.ts`: biletul, anti-passback-ul și Accept-ul rămân aceleași):
  - `src/routes/chiosc.tsx` → `runIdentify()`: pentru metoda „Față”, apelează `identifyFace('kiosk')`, apoi deschide contul cu `uid`-ul primit;
  - `src/routes/plata.tsx` → `identifyCustomer()`: `identifyFace('payment')` setează participantul, apoi fluxul Accept → `payFromBalance` rămâne neschimbat;
  - `src/routes/intrare.tsx`: decizia se ia pe poartă. Pagina devine **oglinda live** a porții (ascultă ultimul eveniment din Firestore și afișează ecranul verde sau roșu). Butonul de simulare rămâne pentru demo;
  - `src/routes/aplicatie.tsx`: modalul de înrolare simulat devine „Înrolarea se face la prima intrare” (decizia 2). Acordul rămâne în aplicație;
  - `src/components/facepass/shared.tsx` → `CameraPanel`: arată starea reală din `/health` (cameră, depth, „Apropie-te la 50–66 cm”).
- Mapează statusurile la mesaje în română: `SPOOF` → „Nu am putut verifica prezența. Folosește QR-ul sau cardul.”, `TOO_CLOSE` → „Fă un pas înapoi (50–66 cm).”, `UNCERTAIN` / `NO_MATCH` → „Nu te-am recunoscut. Folosește QR-ul sau cardul.”, `CAMERA_ERROR` → „Camera nu este disponibilă.”
- **Acceptare:** cu dispozitivul pornit, chioșcul (START + fața reală) deschide contul corect, iar plata identifică persoana și debitează după Accept; cu dispozitivul oprit, site-ul funcționează exact ca acum.

### Faza 4: banii pe server
- Azi plata rulează în browserul participantului, pentru că regulile cer ca scrierea să o facă proprietarul contului. Un terminal real nu e autentificat ca participantul. **Mută `payFromBalance` pe server** (FastAPI + Admin SDK, pe dispozitiv sau separat): `POST /wallet/pay {uid, amount, method, station_id, accept_token}`, cu aceeași logică de registru (portează `wallet.ts` în Python, cu teste) și aceleași înregistrări `REJECTED`.
- Alimentarea reală: un procesator de plăți în mod test (de exemplu Stripe), al cărui webhook face ca serverul să scrie `TOP_UP`.
- La final, **strânge regulile:** clientul nu mai poate scrie `balance` sau `transactions` (doar serverul). Actualizează testele din `scripts/e2e/`.
- **Acceptare:** plata reușește de pe un browser care **nu** e autentificat ca participantul; un client nu mai poate modifica soldul nici măcar cu un registru „corect”.

### Faza 5: strângerea regulilor și a datelor
- `face_status = CONFIRMED` și `face_templates` se scriu **doar de server**. Clientul poate doar să dea sau să retragă acordul (`NOT_ENROLLED` la retragere).
- `nfc_uid` folosește formatul hex; politica de ștergere a fețelor e sincronizată (decizia 3); `audit_logs` e doar pentru server; există retenție și un raport de intrări și fraude pentru organizatori.

### Faza 6: măsurători și demo
- Un benchmark pe fețele echipei, în lumina din locație (2–3 condiții): rata de potriviri false, rata de refuzuri greșite, timpul mediu. Calibrează pragurile doar din aceste date.
- Scenariul de demo: cont nou → acord în aplicație → prima intrare cu cardul și înrolare → a doua intrare doar cu fața → plată cu fața + Accept → chioșc START → blocarea brățării → poză pe telefon respinsă.

## 7. Maparea câmpurilor SQLite (poartă) ↔ Firestore (site)

| SQLite `participants` | Firestore `participants/{uid}` | Observații |
|---|---|---|
| `firebase_uid` (nou) | id-ul documentului (`uid`) | cheia comună |
| `full_name` | `name` | |
| `ticket_code` | `ticket_code` | site-ul validează `^FP-[0-9]{6}$`; la import generează coduri FP- sau relaxează regula |
| `ticket_valid` | `ticket_status == "VALID"` | `REVOKED` → false |
| `nfc_uid` (hex) | `nfc_uid` | aliniază formatul (decizia 4) |
| `nfc_text` | – | rămâne local |
| `face_status` `ENROLLED` / `NOT_ENROLLED` | `face_status` `CONFIRMED` / `NOT_ENROLLED` (`PENDING` neutilizat) | scris doar de server |
| `face_template` (Fernet) | – | **rămâne pe dispozitiv**; `face_templates/{uid}` are doar metadate |
| `face_enrolled_at` | `face_templates/{uid}.updated_at` | |
| `face_consent` | `face_consent` + `consent_text_version` + `consent_given_at` | acordul vine din aplicație |
| – | `inside` | anti-passback, citit și scris de poartă |
| `audit_logs` | `audit_logs` (nou, doar server) + `entries` pentru intrări | |
| `digital_passes` | – (QR-ul din aplicație vine din `ticket_code`) | de decis dacă mai e nevoie |

## 8. Cum lucrezi

- Prima ta replică: rezumi în cel mult 10 rânduri ce ai înțeles, apoi prezinți **deciziile din secțiunea 5**, cu recomandarea ta, și aștepți confirmarea.
- Apoi faci fazele în ordine, câte un pas mic. După fiecare pas rulezi testele (`npx vitest run`, `npx tsc --noEmit`, `pytest` pe dispozitiv) și arăți rezultatul real, nu „ar trebui să meargă”.
- **Ceri acordul înainte de:** ștergeri de date, migrări pe baza reală, publicarea regulilor Firestore (le publică utilizatorul în consolă), push în git.
- Nu reimplementezi ce există deja pe poartă (motorul, liveness-ul, camera); îl expui și îl conectezi.
- Dacă ceva nu e realist pentru demo, spui direct și propui varianta mai simplă.
