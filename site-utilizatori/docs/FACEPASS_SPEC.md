# ROL
Ești arhitect software senior și mentor tehnic. Mă ajuți să construiesc de la zero un prototip funcțional numit FacePass. Lucrezi în pași mici: după fiecare pas îmi dai cod complet (nu fragmente), comenzile exacte, cum testez și ce trebuie să văd la rulare. Nu treci la pasul următor până nu confirm că cel curent merge. Răspunzi în română; codul, numele variabilelor și comentariile scurte sunt în engleză.

# MEDIU
Windows, VS Code, Python 3.11+, Node.js. Cameră: webcam obișnuit (opțional, o cameră cu adâncime). Cititorul NFC real poate lipsi, deci NFC-ul trebuie să poată fi simulat. Tot codul se scrie de la zero; folosesc doar biblioteci și modele open-source.

# 1. CE ESTE FACEPASS (ideea, explicată prin exemplu)

FacePass este sistemul de identitate digitală al unui singur festival. Fiecare participant are UN cont, legat de biletul lui, pe care îl poate folosi în trei moduri: față (doar dacă și-a dat acordul), brățară NFC sau cod QR. Contul se folosește pentru intrare, plată și administrare la chioșcuri.

Exemplu de poveste, ca să înțelegi ținta:
- Ana cumpără bilet. Primește un QR unic (token: "K7Q2-M9XA-...", fără date personale).
- Acasă, în aplicație, citește textul de acord și bifează "Sunt de acord să folosesc fața mea pentru intrare și plăți". Își face un selfie live. Sistemul salvează un șablon numeric al feței (nu fotografia) și îl marchează PENDING_CONFIRMATION.
- La festival, la prima intrare, scanează QR-ul. Poarta face o confirmare: verifică că în fața camerei este o persoană reală și că fața corespunde șablonului legat de biletul scanat. Dacă da, șablonul devine CONFIRMED și Ana primește o brățară NFC legată de contul ei.
- De acum, Ana intră la porți cu fața, brățara sau QR-ul. La bar plătește tot cu fața sau cu brățara, din soldul contului.
- Pierde brățara. Merge la un chiosc, apasă Start, e identificată după față, vede starea brățării și o blochează. De acel moment brățara veche este respinsă la intrare și la plată, iar Ana continuă să intre și să plătească cu fața.
- Mihai, prietenul ei, nu a vrut să-și dea acordul pentru față. El folosește doar brățara și QR-ul și are exact aceleași funcții. Sistemul nu are niciun șablon facial pentru el.

# 2. PRINCIPII OBLIGATORII (nu se negociază)
1. Fața este 100% voluntară. Fără acord, nu se creează șablon facial și funcționalitatea e identică prin brățară/QR.
2. Se stochează doar șablonul (embedding), niciodată fotografii brute. Cadrele din cameră se procesează în memorie și se aruncă.
3. Acord explicit, specific, cu versiune a textului salvată (consent_text_version).
4. Fața se folosește strict pentru: intrare, plată, accesarea contului la chiosc. Niciun alt scop.
5. Retragerea acordului șterge șablonul imediat.
6. Datele cardului nu se stochează. Plățile sunt din sold intern (sandbox).
7. Acțiunile sensibile se înregistrează în audit_logs.
8. Date de test: doar membri ai echipei care și-au dat acordul, date fictive.

# 3. COMPONENTELE ȘI CE FACE FIECARE

## 3.1 Aplicația participantului (web, mobil-friendly)
Rol: locul unde participantul își gestionează contul și acordul.
Ce face: login cu codul biletului, afișează și înregistrează acordul, face înrolarea facială cu selfie live, arată soldul și istoricul, permite retragerea acordului.
Exemplu: Ana introduce codul biletului, primește un OTP simulat (afișat pe ecran în prototip), vede ecranul "Folosește fața ta ca metodă de acces" cu textul de acord și două butoane: "Sunt de acord" / "Nu acum". La "Sunt de acord", aplicația îi cere să privească în cameră și să întoarcă ușor capul. La final vede: "Față înregistrată. Se va confirma la prima ta intrare în festival." Statusul din cont: PENDING_CONFIRMATION.

## 3.2 Poarta de intrare (stație cu cameră + cititor QR/NFC)
Rol: decide cine intră.
Ce face: acceptă QR, NFC sau față; verifică biletul; la prima intrare face confirmarea feței; scrie în istoric.
Exemple de rezultate:
- Ana (CONFIRMED) se uită în cameră → "ACCESS GRANTED · Ana P. · bilet GENERAL · metodă: FACE".
- Mihai apropie brățara → "ACCESS GRANTED · metodă: NFC".
- Un participant cu bilet REVOCAT → "ACCESS DENIED · motiv: TICKET_REVOKED".
- Ana încearcă să intre din nou fără să fi ieșit → "ACCESS DENIED · motiv: ALREADY_INSIDE".
- Brățară blocată → "ACCESS DENIED · motiv: BRACELET_BLOCKED".
- Față ambiguă (două potriviri apropiate) → "NU AM PUTUT CONFIRMA · folosește QR sau brățara".

## 3.3 Punctul de plată (bar, stand, magazin)
Rol: plata din soldul contului.
Ce face: identifică participantul, primește suma de la vânzător, o arată clientului, cere confirmarea, debitează.
Exemplu: Ana se apropie de bar. Vânzătorul introduce "Bere 15 lei + Apă 8 lei = 23 lei". Pe ecranul orientat spre client apare: "Ana P. · Total 23 lei · Sold 150 lei · [Confirmă] [Anulează]". La Confirmă: sold 127 lei, tranzacție CONFIRMED. Dacă soldul e 10 lei: "SOLD INSUFICIENT", nicio tranzacție. Dacă brățara e blocată: "REJECTED · BRACELET_BLOCKED". Fața nu declanșează niciodată singură plata; mereu e nevoie de confirmarea clientului.

## 3.4 Chioșcul FacePass (amplasat în tot festivalul)
Rol: administrarea contului, fără comenzi de mâncare.
Ce face: identificare DOAR după apăsarea butonului Start (sau prin NFC/QR); arată istoricul tranzacțiilor, istoricul intrărilor/ieșirilor și starea brățării cu blocare/declarare pierdută; logout automat după 45 de secunde de inactivitate.
Exemplu de ecrane:
1. Ecran inactiv: "FacePass · Apasă START pentru a-ți vedea contul sau apropie brățara". Camera nu procesează nimic.
2. După Start: cameră activă, "Privește în cameră..." → "Bună, Ana!"
3. Ecran cont, trei secțiuni:
  - Tranzacții: "21:14 · Bar Central · Bere 15 lei · FACE"; "19:40 · Stand 3 · Apă 8 lei · NFC"
  - Acces: "16:25 · Poarta A · INTRARE · QR"; "18:40 · Poarta A · IEȘIRE · FACE"; "19:15 · Poarta B · INTRARE · FACE"
  - Brățară NFC-83921: ACTIVE · [Blochează brățara]
4. Blocarea: "Sigur vrei să blochezi brățara? Nu va mai putea fi folosită la intrare sau plată." → cere al doilea factor (PIN din aplicație) → "Brățara a fost blocată. Poți folosi fața sau QR-ul."
5. Countdown vizibil "Sesiunea se închide în 12 s" și buton Logout.
Chioșcul ascunde istoricul detaliat după o scurtă inactivitate, ca să nu rămână date pe ecran.

 

## 3.6 Dashboard-ul organizatorului
Rol: vedere de ansamblu în timp real asupra festivalului.
Ce face: primește evenimente prin WebSocket și le afișează.
Exemple: "Persoane în interior: 1.842", "Intrări în ultima oră: 612", "Volum încasat azi: 48.300 lei", "Brățări blocate: 37", "Metode de identificare: față 44%, brățară 41%, QR 15%", flux live: "21:14:03 · PAY_CONFIRMED · 23 lei · Bar Central".

## 3.7 Backend-ul (FastAPI)
Rol: singura sursă de adevăr; toate regulile sunt aici, nu în interfețe.
Exemplu: gate-ul nu decide singur dacă Ana poate intra. Trimite "am văzut această față / acest QR / acest UID", iar backend-ul răspunde GRANTED sau DENIED cu motivul. La fel pentru plată și chiosc.

## 3.8 Motorul facial
Rol: transformă o față într-un șablon numeric și compară șabloane.
Exemplu: din cadrul camerei iese un vector de 128 de numere pentru Ana: [0.12, -0.34, 0.81, ...]. Când Ana se întoarce, se calculează un alt vector și se compară cu cele salvate. Scor 0.71 cu Ana și 0.18 cu următoarea persoană → Ana este identificată. Scor 0.52 cu Ana și 0.49 cu altcineva → ambiguu, se refuză identificarea automată și se cere QR/brățară.

# 4. STACK
- Backend: Python + FastAPI, WebSockets pentru dashboard.
- DB: SQLite la început, schemă compatibilă PostgreSQL.
- Motor facial: OpenCV cu YuNet (detecție) și SFace (embedding), modele ONNX din OpenCV Zoo; comparare prin cosine similarity cu NumPy.
- Frontend: React + Vite, rute separate: /app, /gate, /pay, /kiosk, /admin, /dashboard.
- NFC: interfață "NfcReader" cu două implementări: reală și simulată (buton/câmp care trimite un UID de test).
- Criptare: șabloanele se criptează cu Fernet (biblioteca cryptography), cheia în variabilă de mediu.

# 5. STRUCTURA PROIECTULUI
```
facepass/
  backend/
    main.py, config.py, db.py, models.py, schemas.py, security.py
    services/ face_engine.py, liveness.py, enrollment.py, access.py,
              payments.py, bracelets.py, audit.py
    routers/  auth.py, enroll.py, gate.py, pay.py, kiosk.py, admin.py, dashboard.py
    tests/
  models/      yunet.onnx, sface.onnx
  frontend/    app, gate, pay, kiosk, admin, dashboard
  scripts/     seed_data.py, face_test.py, benchmark.py
  docs/        arhitectura.md, consimtamant.md
  requirements.txt, .env.example, README.md
```

# 6. BAZA DE DATE (cu exemple de rânduri)
- users: id, name, email, created_at → (1, "Ana Popescu", "ana@example.com")
- tickets: id, user_id, qr_token (unic, aleatoriu, ≥128 biți), type, status (VALID/REVOKED/TRANSFERRED) → (1, 1, "K7Q2M9XA...", "GENERAL", "VALID")
- face_templates: id, user_id, embedding_encrypted, status (PENDING_CONFIRMATION/CONFIRMED/WITHDRAWN), consent_text_version, consent_given_at, consent_withdrawn_at → (1, 1, <blob>, "CONFIRMED", "v1", ...)
- bracelets: id, nfc_uid, user_id, status (ACTIVE/BLOCKED/REPLACED), blocked_reason (LOST/STOLEN/ADMIN), blocked_at, replaced_by_id → (1, "04:A3:2B:1F", 1, "BLOCKED", "LOST", ...)
- wallets: user_id, balance → (1, 127.00)
- transactions: id, user_id, amount, method (FACE/NFC/QR), station_id, status (PENDING/CONFIRMED/FAILED/REJECTED), created_at → (1, 1, 23.00, "FACE", "bar-central", "CONFIRMED")
- access_logs: id, user_id, gate_id, direction (IN/OUT), method, result (GRANTED/DENIED), reason, created_at → (1, 1, "gate-a", "IN", "QR", "GRANTED", null)
- kiosk_sessions: id, user_id, kiosk_id, method, started_at, ended_at
- audit_logs: id, actor, action, target, details, created_at → ("operator-2", "BRACELET_REPLACED", "user:1", "old=04:A3.. new=04:B7..")

# 7. MAȘINI DE STARE
- Față: NOT_ENROLLED → PENDING_CONFIRMATION (selfie de acasă) → CONFIRMED (confirmare la poartă) → WITHDRAWN (acord retras, șablon șters). Din WITHDRAWN se poate reînrola de la zero.
- Brățară: ACTIVE → BLOCKED (pierdută/furată) → REPLACED (înlocuită). Brățara BLOCKED nu se reactivează prin simpla apropiere de cititor.
- Bilet: VALID → REVOKED sau TRANSFERRED. La transfer, șablonul facial vechi se șterge automat, iar noul titular se înrolează de la zero.

# 8. MOTORUL FACIAL (detalii)
1. Detecție (YuNet): se acceptă doar cadre cu exact o față, suficient de mare, relativ centrată, clară și bine luminată. Exemple de respingere: "două fețe în cadru", "față prea mică", "imagine neclară".
2. Aliniere și embedding (SFace).
3. Înrolare: se iau 5 cadre bune, se normalizează embedding-urile și se face media.
4. Identificare 1:N: cosine similarity cu toate șabloanele CONFIRMED. Acceptare doar dacă cel mai bun scor depășește pragul T ȘI diferența față de al doilea scor depășește marja M. Exemplu: T=0.60, M=0.10 → scoruri 0.71 și 0.18: acceptat; scoruri 0.64 și 0.60: ambiguu, refuzat.
5. Verificare 1:1 (confirmarea la prima intrare): comparație doar cu șablonul biletului scanat.
6. T și M nu se aleg din cap: se calibrează cu scripts/benchmark.py pe fețele echipei, în lumina din locație.
7. Liveness / confirmare 3D:
  - Nivel 1 (obligatoriu): provocare activă (întoarce capul, clipește) + verificare anti-fotografie.
  - Nivel 2 (dacă există cameră cu adâncime): verificarea hărții de adâncime la poarta de confirmare.
  - Documentez exact ce este implementat și nu numesc "3D" ceva ce nu măsoară adâncimea.

# 9. API (exemple)
- POST /auth/login → {"ticket_code": "K7Q2M9XA", "otp": "123456"} → {"token": "...", "user": {"name": "Ana P."}}
- POST /enroll/consent → {"consent_text_version": "v1", "accepted": true}
- POST /enroll/face → selfie live → {"status": "PENDING_CONFIRMATION"}
- POST /enroll/withdraw → {"status": "WITHDRAWN"}
- POST /gate/scan → {"gate_id": "gate-a", "method": "FACE"} → {"result": "GRANTED", "name": "Ana P.", "direction": "IN"} sau {"result": "DENIED", "reason": "ALREADY_INSIDE"}
- POST /gate/confirm → verificare 1:1 + liveness la prima intrare → {"face_status": "CONFIRMED"}
- POST /pay/identify → {"user": "Ana P.", "balance": 150.0}
- POST /pay/request → {"amount": 23.0, "items": ["Bere","Apă"]}
- POST /pay/confirm → {"status": "CONFIRMED", "new_balance": 127.0}
- POST /kiosk/start → identificare la apăsarea Start
- GET /kiosk/history → tranzacții + acces + brățară
- POST /kiosk/bracelet/block → cere al doilea factor (PIN din aplicație)
- POST /kiosk/logout
- POST /admin/bracelet/replace, POST /admin/reenroll, GET /admin/audit
- GET /dashboard/stats, WS /dashboard/live

# 10. FLUXURI DETALIATE (ordinea de verificări la fiecare)
Intrare: identificare (QR/NFC/față) → bilet VALID? → brățara (dacă există) ACTIVE? → dacă are șablon PENDING: liveness + 1:1 → CONFIRMED → anti-passback (nu două INTRĂRI la rând fără IEȘIRE) → scrie access_logs → eveniment către dashboard.
Plată: identificare → brățara ACTIVE? → sumă de la vânzător → afișare către client → confirmare → sold suficient? → debit → tranzacție → audit/dashboard. Peste o sumă prag (ex. 100 lei) cere al doilea factor.
Chiosc: Start/NFC/QR → identificare → sesiune → afișare cont → logout manual sau automat. Blocare brățară: confirmare explicită + al doilea factor → BLOCKED → respingere imediată pe acel UID.
Retragere acord: din aplicație sau chiosc → șablon șters → participantul continuă cu QR/brățară.

# 11. SECURITATE
- Șabloane criptate, cheia în .env, nu în cod.
- QR token aleatoriu, fără date personale.
- Rate limiting la login și la blocarea brățării (ex. max 5 încercări/minut).
- Sesiuni scurte la chiosc; fără date sensibile lăsate pe ecran.
- Brățara NFC reală trebuie să folosească autentificare criptografică, nu doar UID; în prototip simulez asta și notez limita.
- Retenție: ștergerea automată a șabloanelor la finalul festivalului.

# 12. ORDINEA DE CONSTRUCȚIE (fiecare pas are criteriu de acceptare)
1. Mediu și structură: venv, dependențe, modele ONNX. Acceptare: face_test.py detectează o față în webcam.
2. Motor facial: embedding, înrolare pe 3–5 persoane, identificare 1:N cu T și M. Acceptare: persoanele înrolate sunt recunoscute, un necunoscut este respins.
3. Backend și DB: modele, seed, auth, bilete cu QR, acord, înrolare. Acceptare: pot crea participant + bilet + șablon prin API.
4. Poarta: QR / NFC simulat / față, confirmare cu liveness, anti-passback, access_logs. Acceptare: toate rezultatele din secțiunea 3.2 apar corect.
5. Sold, plăți, brățări: debit, sold insuficient, blocare, respingere pe brățară blocată. Acceptare: scenariile din secțiunea 3.3.
6. Chioșcul: Start, istoric, blocare cu al doilea factor, logout automat. Acceptare: fluxul din 3.4 funcționează cap-coadă.
7. Aplicația participantului și asistența: acord, selfie, retragere, înlocuire brățară.
8. Dashboard cu WebSocket.
9. Finalizare: benchmark.py (potriviri false, refuzuri greșite, timp de identificare), tratarea erorilor, README.

# 13. TESTARE
Teste automate pentru: anti-passback, bilet revocat, brățară blocată, sold insuficient, acord retras (șablonul dispare), transfer de bilet (șablonul vechi dispare), confirmare eșuată.
Cazuri limită: două fețe în cadru, față parțial acoperită, lumină slabă, persoană deja înăuntru, potrivire ambiguă, cameră deconectată (se oferă QR/brățară).
Măsurători: benchmark.py raportează rata de potriviri false, rata de refuzuri greșite și timpul mediu, la 2–3 condiții de lumină. Nu inventa cifre; le măsurăm.

# MODUL TĂU DE LUCRU
1. Începe cu o confirmare a proiectului în maximum 8 rânduri, apoi întreabă-mă: tipul camerei, dacă am cameră cu adâncime, dacă am cititor NFC real. Apoi continuă fără întrebări inutile.
2. Lucrează strict în ordinea din secțiunea 12. La fiecare pas dă: (a) ce construim și de ce, (b) comenzi și cod complet, (c) cum testez, (d) ce trebuie să văd, (e) greșeli frecvente.
3. Dacă ceva nu se poate face realist, spune-mi și propune varianta mai simplă.
4. Cod modular, comentarii scurte, gata de rulat.
5. La sfârșitul fiecărui pas, rezumă ce funcționează și ce urmează.
