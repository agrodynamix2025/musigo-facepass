# FacePass — intrare la festival cu card NFC, cod QR și față

Proiect de hackathon. O poartă de festival pe o placă **Arduino VENTUNO Q**, cu cameră 3D (Orbbec Astra S),
cititor NFC RC522, ecran TFT și barieră cu servo. Participanții intră prima dată cu brățara NFC sau cu
codul QR de pe bilet, apoi doar cu fața. Fața nu pleacă de pe placă: șablonul e criptat local (Fernet).

## Ce e în repo

| Folder | Ce face |
|---|---|
| `gate_interactive.py`, `backend/` | Poarta (Python, pe placă): camera 3D cu verificare de viață pe adâncime, recunoaștere YuNet + SFace, NFC, QR semnat, API pe portul 8000, imagine live pe 8080 |
| `arduino-mcu/` | Aplicația Arduino (App Lab): sketch-ul MCU pentru RC522, servo, TFT, plus legătura Bridge |
| `ecosystem/site/` | Panoul de admin (React + Vite, port 4000): statistici live, poarta, oameni, hartă, simulare la scară mare |
| `ecosystem/app/` | Aplicația pentru participanți (React + Capacitor, port 4100 / Android): bilet cu QR, portofel, cumpărături, blocare card |
| `site-utilizatori/` | Site-ul pentru participanți (TanStack Start + Firebase Auth, port 3100): cont, bilet, intrare, chioșc, terminal de plată |
| `scripts/` | Descărcare modele, test cameră, autotest poartă, ștergere date biometrice |
| `patches/openni/_openni2.py` | Patch pentru wrapper-ul Python OpenNI (structura OniDeviceInfo de 1028 de octeți) |
| `openni2_redist_arm64/` | Drivere OpenNI2 pentru Astra S pe ARM64 |
| `models/wechat_qr/` | Modelele OpenCV WeChat pentru citirea codurilor QR |
| `docs/` | Specificație, pinout, regulile Firestore, predarea porții |

## Pornire pe placă

```bash
cp .env.example .env              # completează FERNET_KEY, FACE_STATION_KEY, GOOGLE_APPLICATION_CREDENTIALS
python3 -m venv venv && ./venv/bin/pip install -r requirements.txt
cp patches/openni/_openni2.py venv/lib/python3.12/site-packages/openni/_openni2.py   # nu face upgrade la openni
bash scripts/download_models.sh   # YuNet + SFace
./venv/bin/python -u gate_interactive.py --trigger camera --preview-port 8080 --keep-faces
```

Aplicația MCU: `arduino-app-cli app start arduino-mcu` (din App Lab sau de pe placă).

Site-uri (Node 20+):

```bash
cd ecosystem && npm install
echo "VITE_STATION_KEY=<cheia stației>" > .env.local
npx vite --config vite.site.config.ts   # admin, :4000
npx vite --config vite.app.config.ts    # aplicația, :4100

cd site-utilizatori && npm install
cp .env.example .env.local              # completează cheile web Firebase
npx vite dev --port 3100
```

Logarea Firebase merge doar de pe domenii autorizate în consola Firebase (`localhost` e autorizat implicit).

## Securitate

- Cheile (`.env`, `.env.local`, contul de serviciu Firebase) nu sunt în repo; vezi `.env.example`.
- Fețele și pozele nu se urcă în Firebase și nici aici: rămân pe placă, criptate.
- Codurile QR sunt semnate (HMAC), deci nu pot fi falsificate.
- Pagina „Simulare” din panoul de admin folosește date generate, marcate clar ca simulare.
