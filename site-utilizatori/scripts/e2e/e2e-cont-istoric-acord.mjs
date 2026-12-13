// End-to-end test against the REAL Firebase project (user-approved):
// UI flows in the browser + independent verification of participants/{uid} through the Firestore REST API,
// plus security-rule checks. Leaves one test user + its document (rules forbid client-side delete).
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const out = process.argv[2] ?? ".";
const env = Object.fromEntries(
  readFileSync(new URL("../../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^VITE_/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const KEY = env.VITE_FIREBASE_API_KEY;
const PROJECT = env.VITE_FIREBASE_PROJECT_ID;
const base = process.env.BASE_URL ?? "http://localhost:8080";
const email = `facepass.test.${Date.now()}@example.com`;
const password = `Fp-${crypto.randomUUID()}`;
const NAME = "Test FacePass";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (m) => results.push(`PASS ${m}`);
const bad = (m) => results.push(`FAIL ${m}`);

// ---------- Firestore REST helpers ----------
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/participants`;
async function restSignIn() {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: `${base}/` },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`REST sign-in failed: ${j.error?.message}`);
  return { token: j.idToken, uid: j.localId };
}
function decode(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(decode);
  return v;
}
async function getDoc(token, uid) {
  const r = await fetch(`${DOCS}/${uid}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json();
  return { status: r.status, doc: j.fields ? Object.fromEntries(Object.entries(j.fields).map(([k, v]) => [k, decode(v)])) : null };
}
async function listSub(token, uid, name) {
  const r = await fetch(`${DOCS}/${uid}/${name}`, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json();
  return (j.documents ?? []).map((d) => Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, decode(v)])));
}
async function waitSub(token, uid, name, pred, label) {
  let last = [];
  for (let i = 0; i < 40; i++) {
    last = await listSub(token, uid, name);
    if (pred(last)) return last;
    await sleep(500);
  }
  throw new Error(`subcolecția ${name} nu a ajuns la starea așteptată (${label}). Ultima listă: ${JSON.stringify(last)}`);
}
async function waitDoc(token, uid, pred, label) {
  let last = null;
  for (let i = 0; i < 40; i++) {
    last = (await getDoc(token, uid)).doc;
    if (last && pred(last)) return last;
    await sleep(500);
  }
  throw new Error(`Firestore nu a ajuns la starea așteptată (${label}). Ultimul document: ${JSON.stringify(last)}`);
}
async function restPatch(token, path, fields) {
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const r = await fetch(`${DOCS}/${path}?${mask}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  return r.status;
}

// ---------- Browser ----------
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const p = await ctx.newPage();
const pageErrors = [];
p.on("pageerror", (e) => pageErrors.push(e.message));
p.on("console", (m) => { if (m.type() === "error" && !/status of 400/.test(m.text())) pageErrors.push(m.text().slice(0, 200)); });
const see = (t, timeout = 30000) => p.getByText(t).first().waitFor({ timeout });
const noFirestoreError = async () => {
  const alerts = await p.getByRole("alert").allInnerTexts().catch(() => []);
  const fsErr = alerts.find((a) => /Firestore|regulile/i.test(a));
  if (fsErr) throw new Error(`eroare afișată în site: ${fsErr}`);
};

let token = "";
let uid = "";
async function step(name, fn) {
  try { await fn(); ok(name); }
  catch (e) {
    bad(`${name}: ${String(e.message).split("\n")[0]}`);
    await p.screenshot({ path: `${out}/e2e-fail-${name.replace(/\W+/g, "_").slice(0, 40)}.png` }).catch(() => undefined);
  }
}

await step("1. creare cont cu e-mail în „Aplicația ta”", async () => {
  await p.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see("Firebase conectat");
  await p.getByLabel("Nume complet").fill(NAME);
  await p.getByLabel("Adresă de email").fill(email);
  await p.getByLabel("Parolă").fill(password);
  await p.getByRole("checkbox").check();
  await p.getByRole("button", { name: "Creează contul meu" }).click();
  await see("Bună, Test.", 45000);
  await see("Firebase · sincronizat");
  await noFirestoreError();
  ({ token, uid } = await restSignIn());
  await p.screenshot({ path: `${out}/e2e-1-account.png` });
});

await step("2. documentul participants/{uid} există în Firestore, cu valorile corecte", async () => {
  const d = await waitDoc(token, uid, (x) => x.name === NAME, "document creat");
  const expect = { name: NAME, email, ticket_status: "VALID", nfc_uid: null, bracelet_status: "NONE", balance: 150, face_consent: false, face_status: "NOT_ENROLLED", inside: false, consent_text_version: null, consent_given_at: null, consent_withdrawn_at: null, last_tx_id: null };
  for (const [k, v] of Object.entries(expect)) if (d[k] !== v) throw new Error(`${k} = ${JSON.stringify(d[k])}, așteptat ${JSON.stringify(v)}`);
  if (!/^FP-\d{6}$/.test(d.ticket_code)) throw new Error(`ticket_code invalid: ${d.ticket_code}`);
  if ("face_embedding" in d) throw new Error("face_embedding nu trebuia să existe");
  if (!d.created_at || !d.updated_at) throw new Error("lipsesc created_at / updated_at");
  results.push(`     ticket_code generat: ${d.ticket_code}`);
});

await step("3. alimentare 50 lei → balance 200 în Firestore", async () => {
  await p.getByRole("button", { name: "Alimentează" }).first().click();
  await p.getByRole("dialog").getByRole("button", { name: "+50 lei" }).click();
  await p.getByRole("dialog").getByRole("button", { name: /Depozitează în balanță · 50 lei/ }).click();
  await waitDoc(token, uid, (x) => x.balance === 200, "balance 200");
  await noFirestoreError();
});

const pickMe = async () => {
  await p.locator(`select option[value="${uid}"]`).first().waitFor({ state: "attached", timeout: 20000 });
  await p.locator("select").first().selectOption(uid);
};

await step("4. intrare la poartă cu QR → inside=true și brățară legată la prima intrare", async () => {
  await p.goto(`${base}/intrare`, { waitUntil: "load", timeout: 60000 });
  await pickMe();
  await p.getByRole("button", { name: "Cod QR" }).click();
  await p.getByRole("button", { name: "Simulează sosirea participantului" }).click();
  await see("Bun venit, Test!");
  const d = await waitDoc(token, uid, (x) => x.inside === true && x.bracelet_status === "ACTIVE", "inside + brățară");
  if (!/^NFC-\d{5}$/.test(d.nfc_uid)) throw new Error(`nfc_uid invalid: ${d.nfc_uid}`);
  results.push(`     brățară legată: ${d.nfc_uid}`);
  const entries = await waitSub(token, uid, "entries", (l) => l.length === 1, "1 intrare");
  const e = entries[0];
  if (e.gate !== "Poarta A" || e.direction !== "in" || e.method !== "qr" || e.result !== "GRANTED" || !e.created_at) throw new Error(`intrare salvată greșit: ${JSON.stringify(e)}`);
  results.push(`     entries/: ${e.direction} · ${e.gate} · ${e.method} · ${e.created_at}`);
});

await step("5. plată 15 lei la bar (QR + Accept) → balance 185", async () => {
  await p.goto(`${base}/plata`, { waitUntil: "load", timeout: 60000 });
  await pickMe();
  await p.getByRole("button", { name: /Bere artizanală/ }).first().click();
  await p.getByRole("button", { name: "Cere plata" }).click();
  await p.getByRole("button", { name: "Cod QR" }).click();
  await p.getByRole("button", { name: "Simulează identificarea clientului" }).click();
  await p.getByRole("button", { name: "Accept" }).click();
  await see("Plată confirmată");
  await waitDoc(token, uid, (x) => x.balance === 185, "balance 185");
  const txs = await waitSub(token, uid, "transactions", (l) => l.some((x) => x.type === "PAYMENT"), "1 plată");
  const t = txs.find((x) => x.type === "PAYMENT");
  if (t.amount !== 15 || t.merchant !== "Bar Central" || t.method !== "qr" || t.status !== "CONFIRMED" || t.balance_after !== 185 || !t.created_at) throw new Error(`plată salvată greșit: ${JSON.stringify(t)}`);
  results.push(`     transactions/: ${t.amount} lei · ${t.merchant} · ${t.method} · ${t.created_at}`);
});

await step("5b. istoricul rămâne după reîncărcarea paginii", async () => {
  await p.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see("Bună, Test.", 30000);
  await p.getByRole("tab", { name: "Portofel" }).click();
  await see("Bar Central");
  await see("−15 lei");
  await p.getByRole("tab", { name: "Intrări și ieșiri" }).click();
  await see("Intrare · Poarta A");
  await p.screenshot({ path: `${out}/e2e2-history-after-reload.png` });
});

await step("6. acord facial (înrolare simulată) → face_consent=true, CONFIRMED", async () => {
  await p.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see("Bună, Test.", 20000);
  await p.getByRole("button", { name: "Activează identificarea simulată" }).first().click();
  await p.getByRole("dialog").getByRole("checkbox").check();
  await p.getByRole("button", { name: "Simulează selfie-ul live" }).click();
  await see("Identificarea facială simulată este activă");
  const d = await waitDoc(token, uid, (x) => x.face_consent === true && x.face_status === "CONFIRMED", "face CONFIRMED");
  if (d.consent_text_version !== "v1" || !d.consent_given_at || d.consent_withdrawn_at !== null) throw new Error(`date acord greșite: ${JSON.stringify({ v: d.consent_text_version, g: d.consent_given_at, w: d.consent_withdrawn_at })}`);
  results.push(`     acord: versiunea ${d.consent_text_version}, dat la ${d.consent_given_at}`);
  await p.getByRole("tab", { name: "Profil și acord" }).click();
  await see("Versiunea textului de acord");
  await p.screenshot({ path: `${out}/e2e2-consent.png` });
  await p.getByRole("tab", { name: "Biletul meu" }).click();
});

await step("7. chioșc: Start → față → blocare brățară (furată, PIN) → BLOCKED", async () => {
  await p.goto(`${base}/chiosc`, { waitUntil: "load", timeout: 60000 });
  await pickMe();
  await p.getByRole("button", { name: "Start" }).click();
  await p.getByRole("button", { name: "Identifică-mă" }).click();
  await see("Bună, Test!");
  await p.getByRole("button", { name: "Blochează brățara" }).click();
  await p.getByRole("button", { name: "Mi-a fost furată" }).click();
  await p.locator('input[type="checkbox"]').last().check();
  await p.getByLabel("Cod de siguranță din 4 cifre").fill("1234");
  await p.getByRole("button", { name: "Confirmă blocarea" }).click();
  await see("Brățara furată nu mai poate fi folosită");
  await waitDoc(token, uid, (x) => x.bracelet_status === "BLOCKED", "bracelet BLOCKED");
});

await step("8. regulile de securitate resping operațiile interzise", async () => {
  const checks = [
    ["scriere face_embedding", await restPatch(token, uid, { face_embedding: { arrayValue: { values: [{ doubleValue: 0.12 }, { doubleValue: -0.34 }] } } })],
    ["schimbare ticket_status", await restPatch(token, uid, { ticket_status: { stringValue: "REVOKED" } })],
    ["schimbare ticket_code", await restPatch(token, uid, { ticket_code: { stringValue: "FP-000000" } })],
    ["deblocare brățară", await restPatch(token, uid, { bracelet_status: { stringValue: "ACTIVE" } })],
    ["sold absurd (999999)", await restPatch(token, uid, { balance: { integerValue: "999999" } })],
    ["citire cont străin", (await getDoc(token, "alt-participant-test")).status],
    ["ștergere document", (await fetch(`${DOCS}/${uid}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } })).status],
    ["modificare dată acord fără schimbarea acordului", await restPatch(token, uid, { consent_given_at: { timestampValue: "2020-01-01T00:00:00Z" } })],
    ["citire face_templates (chiar și propriul)", (await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/face_templates/${uid}`, { headers: { Authorization: `Bearer ${token}` } })).status],
    ["scriere vector în face_templates", (await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/face_templates/${uid}?updateMask.fieldPaths=embedding_encrypted&updateMask.fieldPaths=status`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ fields: { embedding_encrypted: { stringValue: "gAAAAAB-fake-vector" }, status: { stringValue: "CONFIRMED" } } }) })).status],
    ["modificare tranzacție din registru", await (async () => { const list = await fetch(`${DOCS}/${uid}/transactions`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()); const name = list.documents?.[0]?.name?.split("/").pop(); return restPatch(token, `${uid}/transactions/${name}`, { amount: { integerValue: "1" } }); })()],
    ["plată falsă cu sumă negativă", (await fetch(`${DOCS}/${uid}/transactions?documentId=TX-fake`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ fields: { amount: { integerValue: "-5" }, merchant: { stringValue: "Bar" }, method: { stringValue: "qr" }, status: { stringValue: "CONFIRMED" } } }) })).status],
  ];
  const allowed = checks.filter(([, s]) => s !== 403);
  for (const [label, s] of checks) results.push(`     ${s === 403 ? "refuzat ✓" : `PERMIS ✗ (${s})`}  ${label}`);
  if (allowed.length) throw new Error(`regulile permit: ${allowed.map(([l]) => l).join(", ")}`);
  const d = (await getDoc(token, uid)).doc;
  if (d.ticket_status !== "VALID" || d.bracelet_status !== "BLOCKED" || d.balance !== 185 || "face_embedding" in d) throw new Error("documentul a fost modificat de o operație interzisă");
});

await step("9. retragere acord → face NOT_ENROLLED", async () => {
  await p.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see("Bună, Test.", 20000);
  await p.getByRole("tab", { name: "Profil și acord" }).click();
  await p.getByRole("button", { name: "Retrage acordul facial" }).click();
  await p.getByRole("button", { name: "Confirmă retragerea" }).click();
  const d = await waitDoc(token, uid, (x) => x.face_consent === false && x.face_status === "NOT_ENROLLED", "face NOT_ENROLLED");
  if (!d.consent_withdrawn_at || d.consent_text_version !== "v1" || !d.consent_given_at) throw new Error(`date retragere greșite: ${JSON.stringify({ v: d.consent_text_version, g: d.consent_given_at, w: d.consent_withdrawn_at })}`);
  results.push(`     acord retras la ${d.consent_withdrawn_at} (versiunea și data acordului rămân pentru evidență)`);
});

await step("10. deconectare + reconectare cu e-mail → datele revin din Firestore", async () => {
  await p.getByRole("tab", { name: "Profil și acord" }).click();
  await p.getByRole("button", { name: "Deconectare" }).click();
  await see("Biletul tău.");
  await p.getByRole("button", { name: "Am deja cont" }).click();
  await p.getByLabel("Adresă de email").fill(email);
  await p.getByLabel("Parolă").fill(password);
  await p.getByRole("button", { name: "Conectează-te" }).click();
  await see("Bună, Test.", 20000);
  await p.getByRole("tab", { name: "Portofel" }).click();
  await see("185");
  await p.screenshot({ path: `${out}/e2e-10-relogin.png` });
});

await browser.close();
console.log(`cont de test: ${email}  (uid ${uid})`);
console.log(results.join("\n"));
console.log(pageErrors.length ? "ERORI ÎN PAGINĂ:\n" + [...new Set(pageErrors)].join("\n") : "fără erori în pagină");
