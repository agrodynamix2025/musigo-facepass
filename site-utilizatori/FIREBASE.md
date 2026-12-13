# FacePass × Firebase

Proiect Firebase: **hackstage-b846e**. Site-ul folosește **Authentication** (Google + e-mail/parolă) și **Cloud Firestore**.
Fără chei în `.env.local`, site-ul rulează automat în **mod demo** (date fictive, fără Firebase).

## 1. Configurare în Firebase Console (o singură dată)

1. **Cheile aplicației web**: ⚙️ Project settings → General → *Your apps* → aplicația web → *Config*.
   Copiază `apiKey` și `appId` în `.env.local`. Fișierul nu ajunge în git, pentru că `*.local` e ignorat.
2. **Authentication** → *Sign-in method*: activează **Google** și **Email/Password**.
3. **Firestore Database** → *Create database* → **Production mode** → locație în Europa.
4. **Reguli**: Firestore → *Rules* → înlocuiește tot cu [`firestore.rules`](firestore.rules) → *Publish*.
   **Republică regulile de fiecare dată când se schimbă fișierul `firestore.rules`.**
5. Deschide site-ul pe **http://localhost:8080**, nu pe `127.0.0.1`: doar `localhost` e autorizat implicit pentru Google.

## 2. Modelul de date

### `participants/{uid}` (un document per cont; `uid` = id-ul din Firebase Auth)

| Câmp | Exemplu | De unde vine |
|---|---|---|
| `name`, `email` | `"Ana Popescu"`, `"ana@gmail.com"` | contul Google sau formularul (e-mailul nu se mai poate schimba) |
| `ticket_code` | `"FP-849213"` | generat automat la creare |
| `ticket_status` | `"VALID"` / `"REVOKED"` | doar operatorul sau backend-ul îl poate schimba |
| `nfc_uid` | `null` → `"NFC-83921"` | legat automat la **prima intrare** |
| `bracelet_status` | `"NONE"` / `"ACTIVE"` / `"BLOCKED"` | blocare din chioșc (ireversibilă pentru participant) |
| `balance` | `150` | sold demo inițial; se modifică la plată și alimentare |
| `face_consent` | `true` / `false` | acordul din aplicație |
| `face_status` | `"NOT_ENROLLED"` / `"PENDING"` / `"CONFIRMED"` | înrolare (simulată) / retragere |
| `consent_text_version` | `"v1"` | versiunea textului de acord acceptat |
| `consent_given_at` | timestamp | momentul acordului (ora serverului) |
| `consent_withdrawn_at` | timestamp / `null` | momentul retragerii (ora serverului) |
| `inside` | `true` / `false` | în festival sau nu (anti-passback) |
| `created_at`, `updated_at` | timestamp | server |

| `last_tx_id` | `"TOPUP-1797…-a1b2c3"` | ultima intrare din registru care a schimbat soldul |

### `participants/{uid}/transactions/{id}`: registrul de bani (doar adăugare)

| Câmp | Valori |
|---|---|
| `type` | `"TOP_UP"` (alimentare) / `"PAYMENT"` (plată) |
| `amount` | lei întregi; alimentare ≤ 1000, plată ≤ 10000 |
| `merchant` | `"Bar Central"` / `"Alimentare cont"` |
| `method` | `face` / `qr` / `nfc` pentru plăți, `card` (simulat) pentru alimentări |
| `station_id` | `"bar-central"` sau `null` |
| `status` | `"CONFIRMED"` / `"REJECTED"` |
| `reason` | `null` / `"INSUFFICIENT_FUNDS"` / `"BRACELET_BLOCKED"` (doar la respinse) |
| `balance_after` | soldul după operație |
| `created_at` | ora serverului |

**De ce e sigur (fără server):** soldul se schimbă doar într-o tranzacție Firestore atomică (`runTransaction`) care scrie, în aceeași operație, și intrarea în registru. Regulile verifică:
- orice schimbare de sold trebuie să indice (`last_tx_id`) o intrare **nouă**, `CONFIRMED`, scrisă în aceeași operație;
- calculul trebuie să fie exact: `sold nou = sold vechi + amount` la alimentare, respectiv `sold vechi − amount` la plată, iar `balance_after` = soldul nou;
- o intrare `CONFIRMED` nu poate exista fără schimbarea soldului, iar una `REJECTED` nu poate schimba soldul;
- registrul nu se poate modifica sau șterge; brățara blocată nu poate plăti (fața și QR-ul, da).

**Limită:** alimentarea e o plată simulată cu cardul, deci un utilizator avansat și-ar putea adăuga singur bani prin API (max 1000 lei pe operație, cu urmă în registru). Pentru bani reali e nevoie de un procesator de plăți (de ex. Stripe) și de un server (Cloud Functions sau FastAPI) care confirmă plata înainte să scrie în sold.

### `participants/{uid}/entries/{id}`: istoricul intrărilor și ieșirilor (doar adăugare)

`gate`, `direction` (`in`/`out`), `method`, `result` (`GRANTED`), `created_at`

### `face_templates/{uid}`: câmpuri pregătite pentru vectorul feței

| Câmp | Acum | Mai târziu (completat de backend) |
|---|---|---|
| `embedding_encrypted` | `null` | cele 128 de numere SFace, **criptate (Fernet)** |
| `embedding_dim` | `128` | `128` |
| `model` | `"opencv_zoo/face_recognition_sface_2021dec"` | idem |
| `status` | `"EMPTY"` | `"PENDING_CONFIRMATION"` / `"CONFIRMED"` |
| `consent_text_version` | `"v1"` | idem |
| `created_at`, `updated_at` | timestamp | timestamp |

- Documentul se creează **doar când participantul își dă acordul** și se **șterge imediat la retragerea acordului** (FACEPASS_SPEC §2), în aceeași operație atomică cu schimbarea acordului.
- Browserul nu poate citi niciodată acest document și nu poate scrie un vector. Vectorul îl scrie doar serverul, prin Admin SDK.
- Fără acord, nu există niciun document de față (cazul lui Mihai).

## 3. Ce face codul

- `src/lib/firebase.ts`: inițializare lazy, doar în browser (site-ul are SSR).
- `src/features/facepass/participant-doc.ts`: modelul de date și funcții pure (testate în `participant-doc.test.ts`).
- `src/features/facepass/cloud.ts`: crearea documentului fără duplicate, scrierea modificărilor, acordul împreună cu șablonul feței, istoricul.
- `src/features/facepass/cloud-sync.tsx`: sincronizare în timp real între Firestore și store-ul FacePass. Regulile din `simulation.ts` rămân aceleași.
- `src/features/facepass/wallet.ts`: regulile de portofel (pure, testate în `wallet.test.ts`).
- `src/features/facepass/wallet-service.ts`: `subscribeToBalance`, `topUpBalance`, `payFromBalance` (Firestore, atomic).
- `src/features/facepass/use-live-balance.ts`: soldul live folosit în Aplicație, Chioșc și Plată.
- `src/components/facepass/top-up-panel.tsx`: zona „Depozitare fonduri”.

## 4. Limite ale prototipului

- Alimentarea e simulată (vezi mai sus). Plata la bar rulează în același browser cu contul participantului; în realitate terminalul ar avea contul lui de comerciant, iar debitarea ar face-o serverul.
- Unicitatea codului de bilet nu este garantată global (6 cifre aleatorii; suficient pentru demo).
