// Wallet end-to-end on the REAL Firebase project (user-approved test account):
// top-up in the app → kiosk (another tab) updates live → payment at the bar → rejected payment → ledger security.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const out = process.argv[2] ?? ".";
const env = Object.fromEntries(readFileSync(new URL("../../.env.local", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^VITE_/.test(l)).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const KEY = env.VITE_FIREBASE_API_KEY, PROJECT = env.VITE_FIREBASE_PROJECT_ID;
const base = process.env.BASE_URL ?? "http://localhost:8080";
const email = `facepass.test.${Date.now()}@example.com`;
const password = `Fp-${crypto.randomUUID()}`;
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = `https://firestore.googleapis.com/v1/${ROOT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

const decode = (v) => ("stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : "nullValue" in v ? null : "timestampValue" in v ? v.timestampValue : v);
const fields = (doc) => Object.fromEntries(Object.entries(doc.fields ?? {}).map(([k, v]) => [k, decode(v)]));
let token = "", uid = "";
const auth = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const getParticipant = async () => fields(await (await fetch(`${API}/participants/${uid}`, { headers: auth() })).json());
const listTx = async () => ((await (await fetch(`${API}/participants/${uid}/transactions`, { headers: auth() })).json()).documents ?? []).map((d) => ({ id: d.name.split("/").pop(), ...fields(d) }));
async function until(fn, pred, label) { let last; for (let i = 0; i < 40; i++) { last = await fn(); if (pred(last)) return last; await sleep(500); } throw new Error(`${label} — ultima valoare: ${JSON.stringify(last)}`); }

const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const app = await ctx.newPage();
const errors = [];
for (const pg of [app]) pg.on("pageerror", (e) => errors.push(e.message));
async function step(name, fn, page = app) {
  try { await fn(); results.push(`PASS ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n")[0]}`); await page.screenshot({ path: `${out}/ew-fail-${name.replace(/\W+/g, "_").slice(0, 30)}.png` }).catch(() => undefined); }
}
const see = (pg, t, timeout = 30000) => pg.getByText(t).first().waitFor({ timeout });

await step("1. cont nou (e-mail) → sold 150 în Firestore", async () => {
  await app.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see(app, "Firebase conectat");
  await app.getByLabel("Nume complet").fill("Test Portofel");
  await app.getByLabel("Adresă de email").fill(email);
  await app.getByLabel("Parolă").fill(password);
  await app.getByRole("checkbox").check();
  await app.getByRole("button", { name: "Creează contul meu" }).click();
  await see(app, "Bună, Test.", 45000);
  const si = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, { method: "POST", headers: { "Content-Type": "application/json", Referer: `${base}/` }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json();
  token = si.idToken; uid = si.localId;
  await until(getParticipant, (d) => d.balance === 150, "sold 150");
});

// Kiosk in a second tab of the same browser (same signed-in account), kept open the whole time.
const kiosk = await ctx.newPage();
kiosk.on("pageerror", (e) => errors.push(`kiosk: ${e.message}`));
await step("2. chioșc (alt tab): identificare cu QR → sold 150", async () => {
  await kiosk.goto(`${base}/chiosc`, { waitUntil: "load", timeout: 60000 });
  await kiosk.locator(`select option[value="${uid}"]`).first().waitFor({ state: "attached", timeout: 30000 });
  await kiosk.locator("select").first().selectOption(uid);
  await kiosk.getByRole("button", { name: "Start" }).click();
  await kiosk.getByRole("button", { name: "Cod QR" }).click();
  await kiosk.getByRole("button", { name: "Identifică-mă" }).click();
  await see(kiosk, "Bună, Test!");
  await see(kiosk, "150");
}, kiosk);

await step("3. depozitare +50 în aplicație → Firestore 200 + intrare TOP_UP în registru", async () => {
  await app.getByRole("tab", { name: "Portofel" }).click();
  await app.getByRole("button", { name: "+50 lei" }).first().click();
  await app.getByRole("button", { name: /Depozitează în balanță · 50 lei/ }).first().click();
  await see(app, "Ai depozitat 50 lei. Sold nou: 200 lei.");
  const d = await until(getParticipant, (x) => x.balance === 200, "sold 200");
  const tx = (await listTx()).find((t) => t.id === d.last_tx_id);
  if (!tx || tx.type !== "TOP_UP" || tx.amount !== 50 || tx.balance_after !== 200 || tx.status !== "CONFIRMED" || tx.method !== "card") throw new Error(`registru greșit: ${JSON.stringify(tx)}`);
  results.push(`     registru: ${tx.id} · TOP_UP 50 · balance_after 200`);
});

await step("4. chioșcul (celălalt tab) arată 200 fără reîncărcare", async () => {
  await kiosk.bringToFront();
  await see(kiosk, "200");
  await kiosk.screenshot({ path: `${out}/ew-kiosk-live.png` });
}, kiosk);

await step("5. depozitare sumă custom 75 → 275", async () => {
  await app.bringToFront();
  await app.getByLabel(/Altă sumă/).first().fill("75");
  await app.getByRole("button", { name: /Depozitează în balanță · 75 lei/ }).first().click();
  await see(app, "Sold nou: 275 lei.");
  await until(getParticipant, (x) => x.balance === 275, "sold 275");
});

await step("6. plată la bar 15 lei (QR + Accept) → 260; chioșcul se actualizează", async () => {
  await app.goto(`${base}/plata`, { waitUntil: "load", timeout: 60000 });
  await app.locator(`select option[value="${uid}"]`).first().waitFor({ state: "attached", timeout: 30000 });
  await app.locator("select").first().selectOption(uid);
  await app.getByRole("button", { name: /Bere artizanală/ }).first().click();
  await app.getByRole("button", { name: "Cere plata" }).click();
  await app.getByRole("button", { name: "Cod QR" }).click();
  await app.getByRole("button", { name: "Simulează identificarea clientului" }).click();
  await see(app, "275 lei");
  await app.getByRole("button", { name: "Accept" }).click();
  await see(app, "Sold nou 260 lei");
  const d = await until(getParticipant, (x) => x.balance === 260, "sold 260");
  const tx = (await listTx()).find((t) => t.id === d.last_tx_id);
  if (!tx || tx.type !== "PAYMENT" || tx.amount !== 15 || tx.balance_after !== 260 || tx.station_id !== "bar-central" || tx.method !== "qr") throw new Error(`plată în registru greșită: ${JSON.stringify(tx)}`);
  await see(kiosk, "260");
});

await step("7. plată peste sold (5 × 60 = 300) → respinsă, sold neschimbat, REJECTED în registru", async () => {
  await app.getByRole("button", { name: "Comandă nouă" }).click();
  for (let i = 0; i < 5; i++) await app.getByRole("button", { name: /Tricou festival/ }).first().click();
  await app.getByRole("button", { name: "Cere plata" }).click();
  await app.getByRole("button", { name: "Cod QR" }).click();
  await app.getByRole("button", { name: "Simulează identificarea clientului" }).click();
  await app.getByRole("button", { name: "Accept" }).click();
  await see(app, "Sold insuficient");
  const rejected = await until(listTx, (l) => l.some((t) => t.status === "REJECTED"), "tranzacție REJECTED");
  const r = rejected.find((t) => t.status === "REJECTED");
  if (r.reason !== "INSUFFICIENT_FUNDS" || r.amount !== 300 || r.balance_after !== 260) throw new Error(`REJECTED greșit: ${JSON.stringify(r)}`);
  if ((await getParticipant()).balance !== 260) throw new Error("soldul s-a modificat");
  await app.screenshot({ path: `${out}/ew-rejected.png` });
});

await step("8. securitate registru: schimbări de sold fără tranzacție validă sunt refuzate", async () => {
  const pDoc = `${ROOT}/participants/${uid}`;
  const commit = async (writes) => (await fetch(`https://firestore.googleapis.com/v1/${ROOT}:commit`, { method: "POST", headers: auth(), body: JSON.stringify({ writes }) })).status;
  const txWrite = (id, f) => ({ update: { name: `${pDoc}/transactions/${id}`, fields: f }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: "created_at", setToServerValue: "REQUEST_TIME" }] });
  const txFields = (type, amount, after, method = type === "TOP_UP" ? "card" : "qr") => ({ type: { stringValue: type }, amount: { integerValue: String(amount) }, merchant: { stringValue: "Hack" }, method: { stringValue: method }, station_id: { nullValue: null }, status: { stringValue: "CONFIRMED" }, reason: { nullValue: null }, balance_after: { integerValue: String(after) } });
  const balWrite = (balance, txId) => ({ update: { name: pDoc, fields: { balance: { integerValue: String(balance) }, last_tx_id: { stringValue: txId } } }, updateMask: { fieldPaths: ["balance", "last_tx_id"] } });
  const checks = [
    ["sold modificat direct (99999), fără registru", (await fetch(`${API}/participants/${uid}?updateMask.fieldPaths=balance`, { method: "PATCH", headers: auth(), body: JSON.stringify({ fields: { balance: { integerValue: "99999" } } }) })).status],
    ["TOP_UP de 50 dar sold +739 (calcul fals)", await commit([balWrite(999, "TOPUP-hack1"), txWrite("TOPUP-hack1", txFields("TOP_UP", 50, 999))])],
    ["TOP_UP peste limită (5000), calcul corect", await commit([balWrite(5260, "TOPUP-hack2"), txWrite("TOPUP-hack2", txFields("TOP_UP", 5000, 5260))])],
    ["tranzacție CONFIRMED fără schimbarea soldului", await commit([txWrite("TOPUP-hack3", txFields("TOP_UP", 50, 310))])],
    ["PAYMENT înregistrat ca alimentare (sold crescut)", await commit([balWrite(275, "PAY-hack4"), txWrite("PAY-hack4", txFields("PAYMENT", 15, 275))])],
  ];
  for (const [label, s] of checks) results.push(`     ${s === 403 ? "refuzat ✓" : `PERMIS ✗ (${s})`}  ${label}`);
  const leaked = checks.filter(([, s]) => s !== 403);
  if (leaked.length) throw new Error(`regulile permit: ${leaked.map(([l]) => l).join(", ")}`);
  if ((await getParticipant()).balance !== 260) throw new Error("soldul s-a modificat printr-o operație interzisă");
});

await step("9. istoricul din aplicație arată alimentările, plata și plata respinsă (după reîncărcare)", async () => {
  await app.goto(`${base}/aplicatie`, { waitUntil: "load", timeout: 60000 });
  await see(app, "Bună, Test.", 30000);
  await app.getByRole("tab", { name: "Portofel" }).click();
  await see(app, "+50 lei");
  await see(app, "+75 lei");
  await see(app, "−15 lei");
  await see(app, "Respinsă");
  await app.screenshot({ path: `${out}/ew-history.png`, fullPage: true });
});

await browser.close();
console.log(`cont de test: ${email} (uid ${uid})`);
console.log(results.join("\n"));
console.log(errors.length ? "ERORI ÎN PAGINĂ:\n" + [...new Set(errors)].join("\n") : "fără erori în pagină");
