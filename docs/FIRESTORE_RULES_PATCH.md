# Propunere: modificare `firestore.rules` pentru UID-ul real al cardului

**De publicat de: echipa site-ului** (Firebase Console → Firestore → Rules, sau `firebase deploy --only firestore:rules`).
Poarta nu publică reguli.

## De ce

Cititorul RC522 al porții citește UID-ul real al cardului în hex, de exemplu `537CDF26` (4, 7 sau 10 octeți,
adică 8, 14 sau 20 de caractere hex). Regula actuală acceptă doar formatul simulat `NFC-12345`.

Poarta scrie prin Admin SDK, deci regulile nu o blochează pe ea. Problema e în altă parte: dacă un document
`participants/{uid}` conține un `nfc_uid` hex, **orice actualizare făcută de participant din aplicație**
(acord facial, portofel etc.) e respinsă, pentru că documentul nu mai trece validarea de la linia 40.
De aceea poarta **nu trimite** UID-ul real până se publică această modificare (`FIREBASE_PUSH_NFC=0` în `.env`).

## Modificarea (o singură linie, `firestore.rules`, linia ~40)

```diff
-        && (d.nfc_uid == null || (d.nfc_uid is string && d.nfc_uid.matches('^NFC-[0-9]{5}$')))
+        && (d.nfc_uid == null || (d.nfc_uid is string
+            && (d.nfc_uid.matches('^NFC-[0-9]{5}$') || d.nfc_uid.matches('^[0-9A-F]{8,20}$'))))
```

Formatul `NFC-12345` rămâne valid, deci simularea din site merge în continuare.

## Ce NU trebuie schimbat

- `audit_logs`: fără regulă, Firestore refuză din oficiu orice acces din browser. Doar poarta (Admin SDK) scrie acolo.
- `face_templates`: poarta actualizează doar `status` (`CONFIRMED` / `EMPTY`). Vectorul feței nu pleacă de pe poartă,
  iar `embedding_encrypted` rămâne `null`.

## După publicare

Pe poartă se pune `FIREBASE_PUSH_NFC=1` în `~/facepass/.env`. Atunci, la prima intrare cu cardul,
poarta scrie în contul participantului `nfc_uid = <UID hex>` și `bracelet_status = ACTIVE`, iar
blocarea cardului din aplicație (chioșc) are efect la poartă.
