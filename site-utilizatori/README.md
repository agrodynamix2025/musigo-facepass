# FacePass: Festival Flow

**FacePass** este identitatea digitală a unui festival. Fiecare participant are **un singur cont**, legat de bilet, pe care îl folosește la **intrare**, la **plăți** și la **chioșcurile** din festival. Se identifică **cu fața** (doar cu acordul lui) sau **cu codul QR**. Brățara NFC e și ea în model, dar nu apare încă în interfață.

Acest repository conține **site-ul** (4 interfețe + pagina principală), conectat la **Firebase** pentru conturi, sold și istoric.
Recunoașterea facială din site este încă **simulată**. Poarta fizică cu cameră reală (Astra S + Arduino VENTUNO Q) există separat; vezi [`docs/poarta-arduino-predare.md`](docs/poarta-arduino-predare.md). Integrarea celor două părți e descrisă în **[`PROMPT_CAMERA_AI.md`](PROMPT_CAMERA_AI.md)**.

| Document | Ce conține |
|---|---|
| `README.md` (acest fișier) | funcțiile site-ului, pornirea, Firebase, regulile, testele |
| [`FIREBASE.md`](FIREBASE.md) | modelul de date Firestore, câmp cu câmp |
| [`firestore.rules`](firestore.rules) | regulile de securitate exacte (se publică în consola Firebase) |
| [`PROMPT_CAMERA_AI.md`](PROMPT_CAMERA_AI.md) | **promptul pentru Claude**: următorii pași spre camera AI reală + backend |
| [`docs/FACEPASS_SPEC.md`](docs/FACEPASS_SPEC.md) | specificația completă a produsului (principii, GDPR, fluxuri) |
| [`docs/poarta-arduino-predare.md`](docs/poarta-arduino-predare.md) | ce face poarta fizică (Python, YuNet/SFace, liveness 3D, NFC, SQLite) |

---

## 1. Pornire rapidă

**Ai nevoie de Node.js ≥ 22.12**, cerut de Vite 8 și TanStack Start; cu Node 22.4, de exemplu, nu pornește.

```bash
# 1. instalează dependențele
bun install                            # dacă ai bun (proiectul vine din Lovable, care folosește bun)
# sau
npm install --legacy-peer-deps         # npm 10.8 are un bug la dependențele peer; flag-ul îl ocolește

# 2. configurează Firebase (vezi secțiunea 5)
cp .env.example .env.local             # pe Windows: copy .env.example .env.local
# completează VITE_FIREBASE_API_KEY și VITE_FIREBASE_APP_ID în .env.local

# 3. pornește site-ul
npx vite dev --host localhost          # deschide http://localhost:8080
```

- Deschide site-ul pe **`localhost`**, nu pe `127.0.0.1`. Login-ul cu Google acceptă implicit doar `localhost`.
- **Fără `.env.local`**, site-ul pornește în **mod demo**, cu conturi fictive (Ana, Mihai) și fără Firebase.
- Dacă apare eroarea `Cannot find module './rolldown-binding…'`, npm a sărit binarul nativ al `rolldown`. Instalează-l pentru platforma ta, de exemplu:
  `npm install --no-save --legacy-peer-deps @rolldown/binding-win32-x64-msvc@1.2.1`
  (sau `-linux-x64-gnu`, `-linux-arm64-gnu`, `-darwin-arm64`).

**Verificări:**

```bash
npx tsc --noEmit        # verificarea tipurilor TypeScript
npx vitest run          # 41 de teste unitare (reguli, modelul de date, portofel, rute)
```

## 2. Tehnologii și structură

React 19 + TypeScript, **TanStack Start** (SSR, rute pe fișiere), Tailwind CSS v4, componente shadcn/ui, Firebase (Auth + Firestore). Proiectul a fost generat inițial cu **Lovable** și e conectat la el: nu rescrie istoricul git cu force-push.

```
src/
  routes/                    o pagină = un fișier
    index.tsx                pagina principală
    incepe.tsx               meniul cu cele 4 interfețe
    aplicatie.tsx            aplicația participantului (cont, bilet, portofel, acord)
    intrare.tsx              standul de intrare (poarta)
    plata.tsx                terminalul de plată (vânzător + ecranul clientului)
    chiosc.tsx               chioșcul self-service
    __root.tsx               header, footer, provider, CloudSync
  components/facepass/
    shared.tsx               header, navigarea Înapoi/Acasă, cadrul de aparat, camera simulată, bilet…
    history.tsx              listele de tranzacții și de intrări/ieșiri
    top-up-panel.tsx         „Depozitare fonduri”
    dot-sphere.tsx           animația din pagina principală
  features/facepass/
    simulation.ts            REGULILE de business (identificare, poartă, plată); funcții pure
    store.tsx                starea comună (React context): participanți, istoric, sold
    participant-doc.ts       modelul documentelor Firestore + conversii (pur, testat)
    cloud.ts                 accesul la Firestore (creare cont, acord + șablon față, istoric)
    cloud-sync.tsx           sincronizarea live Firestore ↔ store
    wallet.ts                regulile de portofel (pur, testat)
    wallet-service.ts        subscribeToBalance / topUpBalance / payFromBalance (tranzacții atomice)
    use-live-balance.ts      soldul live folosit pe toate ecranele
  lib/firebase.ts            inițializarea Firebase (doar în browser) + mesaje de eroare în română
firestore.rules              regulile de securitate Firestore
scripts/e2e/                 teste automate cap-coadă pe Firebase-ul real
```

**Arhitectura:** paginile **nu** conțin reguli. Ele apelează `simulation.ts` (pentru deciziile de acces și plată) și `wallet-service.ts` (pentru bani). Firebase e izolat în `features/facepass/cloud*.ts` și `wallet-service.ts`, ca să poată fi înlocuit sau completat cu un backend (FastAPI) fără să rescrii interfețele.

## 3. Funcțiile site-ului

### Navigare
- **Header:** logo, cele 4 interfețe mereu vizibile (pe telefon într-o grilă 2×2) și butonul **„Începe”**, care duce la meniu.
- Pe orice interfață, **„Înapoi”** duce logic la **meniu**; din meniu, la **pagina principală**. **„Acasă”** duce mereu la pagina principală. Sub ele apare calea, de exemplu „FacePass / Meniu / Chioșc”.

### Pagina principală (`/`) și meniul (`/incepe`)
- Hero cu sferă de puncte animată (identitate) și trei mesaje scurte: Față sau QR, Un singur sold, Controlul e al tău.
- Meniul are 4 carduri mari, fiecare cu locul de folosire, explicația și ce poți face acolo.

### Aplicația ta (`/aplicatie`): „pe telefon, înainte de festival”
- **Cont:** cu **Google** (numele și e-mailul se iau automat) sau cu **e-mail și parolă**. Există și „Explorează contul Anei (demo)”.
- **Bilet:** cod generat automat (`FP-123456`) și **cod QR**; starea accesului și a brățării.
- **Portofel:** sold **live** și **Depozitare fonduri**: +25, +50, +100, +200 de lei sau o sumă la alegere (lei întregi, maxim 1000), cu o plată cu cardul **simulată** de 0,8 s. Mai jos: istoricul tranzacțiilor (alimentări „+”, plăți „−”, plăți respinse) și al intrărilor și ieșirilor.
- **Profil și acord:** editarea numelui; **acordul facial**, dat sau retras, cu versiunea textului (`v1`), data acordului și data retragerii. Retragerea șterge imediat șablonul facial. Deconectare.

### Intrare festival (`/intrare`): ecranul standului de la poartă
- Ecran orizontal „Privește camera” / „Scanează biletul”. Rezultatul ocupă tot ecranul: verde **„Bun venit, Ana!”** sau roșu, cu motivul refuzului.
- **Reguli:** bilet valid; **anti-passback** (nu poți intra de două ori fără să ieși); fața doar cu acord; la o identificare nesigură, sistemul cere QR-ul.
- La **prima intrare**, contului i se leagă automat o brățară (`NFC-12345`).
- **Panoul „Control simulare”** (sub ecran) alege cine vine și declanșează scanarea. **Camera e simulată.**

### Terminal de plată (`/plata`): două aparate
- **Terminalul barmanului:** produse, comandă, „Cere plata”.
- **Ecranul clientului:** comanda se actualizează **live**. Clientul se identifică (față sau QR), vede suma, soldul live și soldul după plată, apoi apasă **Accept** sau **Anulează**. **Nimic nu se scade fără Accept.**
- Soldul insuficient duce la „Sold insuficient”, iar plata se salvează ca **REJECTED**. O brățară blocată respinge doar plata **cu brățara**; fața și QR-ul merg în continuare.

### Chioșc (`/chiosc`): ecran tactil vertical
- **Ecran gol, doar cu START.** Camera **nu procesează nimic** înainte de START.
- Urmează identificarea (față sau QR), apoi contul: **sold live** (o depozitare făcută de pe telefon apare imediat), tranzacțiile, intrările și ieșirile.
- **Blocarea brățării:** sugestii („pierdută”, „furată”, „o plată pe care nu ai făcut-o”), alegerea motivului, confirmare și **PIN** (demo: `1234`).
- **Ieșire automată** după 60 s de inactivitate, cu bară de timp.

### Ce e real și ce e simulat
| Real (funcționează cap-coadă) | Simulat |
|---|---|
| conturi Google / e-mail, bilet, sold, alimentare, plată, istoric, acord, blocarea brățării, anti-passback, securitatea Firestore | **camera / recunoașterea facială** (se alege persoana din panoul demo), **cititorul de QR**, **plata cu cardul** la alimentare, **cititorul NFC** |

## 4. Mod demo și mod Firebase

| | Mod demo | Mod Firebase |
|---|---|---|
| Când | `.env.local` lipsește sau are valorile `YOUR_…` | `.env.local` completat |
| Conturi | Ana (cu acord facial), Mihai (fără acord) | conturi reale (Google / e-mail) + Ana și Mihai pentru demo |
| Date | doar în memorie (se pierd la reîncărcare) | Firestore, live, sincronizat între taburi și dispozitive |

## 5. Firebase

### De ce Firebase
- **Autentificare gata făcută:** Google și e-mail/parolă, fără server propriu de login.
- **Bază de date în timp real:** cu `onSnapshot`, soldul și istoricul se actualizează **instant** pe toate ecranele. O depozitare de pe telefon apare la chioșc fără reîncărcare.
- **Securitate fără server:** regulile Firestore validează fiecare scriere (cine, ce câmpuri, calculul soldului).
- **Gratuit și rapid** pentru un hackathon: planul Spark, fără card.
- **Limită:** fără server, unele operații (alimentarea simulată, plata de pe terminal) se fac din browserul participantului. Pentru producție trebuie mutate pe un backend (FastAPI sau Cloud Functions). Vezi `PROMPT_CAMERA_AI.md`.

### Proiectul Firebase
| | |
|---|---|
| Proiect | **`hackstage-b846e`** |
| authDomain | `hackstage-b846e.firebaseapp.com` |
| storageBucket | `hackstage-b846e.firebasestorage.app` |
| messagingSenderId | `352815153160` |
| Authentication | **Google** + **Email/Password** activate |
| Firestore | bază `(default)`, Production mode, locație în Europa |
| Reguli | conținutul din `firestore.rules`, publicat |

**Acces pentru un coleg:** proprietarul proiectului îl adaugă din *Firebase Console → ⚙️ Project settings → Users and permissions → Add member* (rol *Editor*). De acolo colegul vede datele, regulile și configurația aplicației web.
**Cheile:** `apiKey` și `appId` se pun în `.env.local` (vezi `.env.example`). Nu sunt parole, pentru că Firebase le include oricum în site, iar protecția vine din reguli. Totuși **nu le punem în git**: `*.local` e ignorat.
**Backend:** pentru server, cu Firebase Admin SDK, se creează un *service account* (*Project settings → Service accounts → Generate new private key*). Fișierul JSON e **secret**: nu intră niciodată în git și nu ajunge niciodată în browser.

### Modelul de date (rezumat; detalii în `FIREBASE.md`)
| Colecție | Ce ține |
|---|---|
| `participants/{uid}` | `name`, `email`, `ticket_code`, `ticket_status`, `nfc_uid`, `bracelet_status`, `balance`, `face_consent`, `face_status`, `consent_text_version`, `consent_given_at`, `consent_withdrawn_at`, `inside`, `last_tx_id`, `created_at`, `updated_at` |
| `participants/{uid}/transactions/{id}` | **registrul de bani**: `type` (`TOP_UP`/`PAYMENT`), `amount`, `merchant`, `method`, `station_id`, `status` (`CONFIRMED`/`REJECTED`), `reason`, `balance_after`, `created_at` |
| `participants/{uid}/entries/{id}` | intrări și ieșiri: `gate`, `direction`, `method`, `result`, `created_at` |
| `face_templates/{uid}` | **câmpuri pregătite pentru vectorul feței**: `embedding_encrypted` (acum `null`), `embedding_dim` 128, `model`, `status` (`EMPTY`), `consent_text_version`. Se creează **doar cu acord** și se **șterge la retragere** |

### Regulile de securitate (`firestore.rules`), pe scurt
**Ce poate face fiecare participant:**
- Își vede **doar propriul** cont și istoric.
- La creare, contul pornește strict cu: bilet `VALID`, sold 150 (demo), fără brățară, fără acord.
- Nu își poate schimba **e-mailul, biletul, statusul biletului** sau data creării.
- **Brățara blocată** nu se mai poate debloca, iar un UID de brățară deja legat nu se poate schimba.

**Acordul facial:** datele lui (versiune, data acordului, data retragerii) se scriu **doar odată cu schimbarea reală a acordului**, cu **ora serverului**.

**Banii:**
- Orice schimbare de **sold** are nevoie de o intrare **nouă**, `CONFIRMED`, în registru, scrisă **în aceeași operație atomică**, cu calcul exact (sold nou = vechi ± sumă; `balance_after` = soldul nou).
- Alimentarea e maxim 1000 de lei pe operație; plata, maxim 10.000. Sumele sunt în lei întregi.
- O plată **REJECTED** nu poate schimba soldul. Plata cu brățara blocată e refuzată.
- Registrul și istoricul sunt **append-only**: nu se modifică și nu se șterg.

**Fața:**
- `face_embedding` **nu poate exista** în `participants`.
- `face_templates`: browserul poate doar crea un șablon **gol**, doar cu acord, și îl poate șterge. **Nu îl poate citi niciodată** și **nu poate scrie un vector**; asta face doar serverul.

**Testat pe proiectul real:** 17 atacuri, toate refuzate (sold modificat direct, calcul fals, alimentare peste limită, tranzacție fără sold, plată deghizată în alimentare, vector scris din browser, bilet modificat, brățară deblocată, cont străin citit, cont șters, dată de acord falsificată, registru modificat, plată falsă cu sumă negativă etc.).

**Publicare:** Firebase Console → Firestore Database → **Rules** → înlocuiești tot cu `firestore.rules` → **Publish**. Republici la fiecare schimbare a fișierului.

## 6. Teste

- **Unitare:** `npx vitest run` (54 de teste, inclusiv formațiile 3D și coregrafia de scroll a paginii principale).
- **Cap-coadă pe Firebase-ul real** (`scripts/e2e/`). Creează conturi de test `facepass.test.…@example.com`, pe care le ștergi după aceea din consolă.
  ```bash
  cd scripts/e2e
  npm init -y && npm install playwright@1.56.1 && npx playwright install chromium
  # cu site-ul pornit pe http://localhost:8080 și .env.local completat:
  node e2e-portofel.mjs .              # depozitare → chioșc live → plată → plată respinsă → atacuri asupra registrului
  node e2e-cont-istoric-acord.mjs .    # cont, bilet, poartă, istoric, acord, blocare brățară, 12 verificări de securitate
  ```
  Variabile opționale: `BASE_URL` și `PW_CHANNEL=msedge|chrome`.

## 7. Ce urmează

1. **Camera AI reală** în locul simulării, conectată la poarta Astra S + VENTUNO Q. Vezi **`PROMPT_CAMERA_AI.md`**.
2. **Backend** (FastAPI sau Cloud Functions + Firebase Admin SDK) pentru plăți între dispozitive diferite, alimentări reale și confirmarea feței pe server.
3. Panou de organizator (dashboard), administrare (revocare bilete, înlocuire brățări), NFC real.
4. Hosting public (Firebase Hosting / Vercel), ca juriul să aibă un link.

## 8. Pagina principală și credite

Pagina principală (`src/routes/index.tsx`) este o poveste 3D pe scroll: un nor de particule (three.js, `src/components/facepass/landing/`) trece prin șase forme (sferă → față → cod QR → monedă → scut → logo), iar camera își schimbă unghiul la fiecare capitol. Scroll fin cu Lenis; animațiile se opresc dacă sistemul cere „reduced motion”.

- **Magic UI** (licență MIT, https://magicui.design): `BlurFade`, `ScrollVelocity` (adaptate în `src/components/magicui/`).
- **Skiper UI**, „Skiper 40” (gratuit, cu atribuire obligatorie, https://skiper-ui.com): linkurile animate din `src/components/skiper/animated-link.tsx`.
