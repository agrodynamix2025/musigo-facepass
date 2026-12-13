# FacePass · ecosistem (site + aplicație + placă), în aceeași rețea Wi-Fi

- **Placa** (`~/facepass/gate_interactive.py`): poarta + serviciul pe :8000. API nou:
  - `/eco/*` — pentru site (personal), cu cheia stației: oameni, statistici, cont, plăți, alimentări.
  - `/app/*` — pentru aplicație, autentificare cu tokenul biletului: catalog, bilet, selfie, buletin, blocare, portofel, hartă.
  - Datele ecosistemului stau în `~/facepass/ecosystem.db` (separat de `facepass.db`). Pozele de buletin: `~/facepass/data/id_photos/` (criptate).
- **Site** (`site/`, port 4000): Live, Poarta (+ generator QR), Chioșc, Bar, Oameni, Hartă.
- **Aplicație** (`app/`, port 4100 în browser; APK prin Capacitor): bilet (tip, extra, QR sau brățară), setare QR în 2 pași (selfie + buletin), portofel, hartă, blocare.

## Rulare
```
npm run dev:site          # http://<placa>:4000  (VITE_BOARD_URL=... pentru alt server)
npm run dev:app           # http://<placa>:4100
```
Poarta trebuie repornită o dată ca să încarce API-ul nou (`/eco`, `/app`) și originile :4000/:4100 din `.env`.

## APK (pe Mac, cu Android Studio instalat)
```
npm run build:app && npx cap sync android
cd android && ./gradlew assembleDebug     # → android/app/build/outputs/apk/debug/app-debug.apk
```
Adresa implicită a plăcii în aplicație: `http://10.230.226.139:8000` (se schimbă din Cont → Conexiune).
