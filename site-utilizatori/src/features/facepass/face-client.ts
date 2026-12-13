// Client for the on-device face service (VENTUNO Q gate, backend/services/face_service.py).
// Configured with VITE_FACE_API_URL (e.g. http://169.254.7.1:8000, or ":8000" = same host as the page)
// and optional VITE_FACE_STATION_KEY in .env.local.
// When VITE_FACE_API_URL is missing, every page keeps the existing simulation.
import { useEffect, useState } from 'react';

const API = (import.meta.env['VITE_FACE_API_URL'] as string | undefined)?.replace(/\/$/, '') || '';
const KEY = (import.meta.env['VITE_FACE_STATION_KEY'] as string | undefined) || '';

/** True when a real face service is configured (otherwise: simulation). */
export const faceServiceEnabled = API !== '';

export type FaceResultStatus =
  | 'MATCH' | 'UNCERTAIN' | 'NO_MATCH' | 'NO_FACE' | 'SPOOF' | 'TOO_CLOSE' | 'CAMERA_ERROR' | 'BUSY' | 'NO_QR' | 'INVALID_QR';
export type IdentifyResult = {
  status: FaceResultStatus; uid?: string; name?: string; similarity?: number; margin?: number; ms?: number;
  /** Real NFC card UID learned at the gate, its block state and whether the person is inside. */
  card?: string | null; card_blocked?: boolean; inside?: boolean;
  /** The card was already confirmed once at the kiosk: face alone is enough now. */
  card_verified?: boolean;
};
export type FaceHealth = { camera: boolean; depth: boolean; model: string; enrolled: number; gate: GateState; busy: boolean };
export type GateState = { state: 'IDLE' | 'SCANNING' | 'SUCCESS' | 'ERROR' | 'FRAUD' | string; text: string };
export type GateEvent = GateState & { id: number; ts: number };

/** ":8000" = same host as the page (works over the USB link and over Wi-Fi alike). */
function base(): string {
  if (API.startsWith(':') && typeof window !== 'undefined') return `${window.location.protocol}//${window.location.hostname}${API}`;
  return API;
}

async function call<T>(path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base()}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(KEY ? { 'X-Station-Key': KEY } : {}) },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export async function faceServiceStatus(): Promise<FaceHealth | null> {
  if (!faceServiceEnabled) return null;
  try { return await call<FaceHealth>('/health', undefined, 4000); } catch { return null; }
}

/** Live face identification (with 3D liveness) on the device camera. Never returns images or vectors. */
export async function identifyFace(purpose: 'gate' | 'kiosk' | 'payment', stationId: string): Promise<IdentifyResult> {
  try {
    // up to ~20 s waiting for the gate to finish serving someone, then a ~6 s live capture
    return await call<IdentifyResult>('/identify', { method: 'POST', body: JSON.stringify({ purpose, station_id: stationId }) }, 45_000);
  } catch {
    return { status: 'CAMERA_ERROR' };
  }
}

/** Kiosk / payment with a QR ticket: waits (up to `seconds`) for a code read by the 3D camera AFTER the call. */
export async function identifyQr(purpose: 'kiosk' | 'payment', stationId: string, seconds = 20): Promise<IdentifyResult> {
  try {
    return await call<IdentifyResult>('/identify-qr', { method: 'POST', body: JSON.stringify({ purpose, station_id: stationId, seconds }) }, (seconds + 10) * 1000);
  } catch {
    return { status: 'CAMERA_ERROR' };
  }
}

/** Reserves the camera for this station (the gate starts no entry sessions meanwhile); 0 releases it. */
export async function holdGate(seconds: number): Promise<void> {
  if (!faceServiceEnabled) return;
  try { await call('/hold', { method: 'POST', body: JSON.stringify({ seconds }) }, 4000); } catch { /* gate offline: nothing to hold */ }
}

/** A participant known only to the gate (no account on the site): kiosk-local demo wallet. */
export function gateOnlyParticipant(uid: string, name: string, r?: IdentifyResult) {
  return { id: uid, name, email: '', ticket: 'Bilet verificat la poartă', balance: 100, consent: true, enrolled: true,
    braceletBlocked: !!r?.card_blocked, inside: !!r?.inside, braceletId: r?.card ?? null };
}

export type CardCheck = { status: 'OK' | 'BLOCKED' | 'MISMATCH' | 'NO_CARD' | 'NO_CARD_LINKED' | 'NOT_FOUND' | 'BUSY' | 'CAMERA_ERROR'; card?: string };
/** Second factor at the kiosk: waits for the participant's own NFC card on the gate reader. */
export async function checkCard(uid: string, seconds = 15): Promise<CardCheck> {
  try { return await call<CardCheck>('/card', { method: 'POST', body: JSON.stringify({ uid, seconds }) }, (seconds + 30) * 1000); }
  catch { return { status: 'CAMERA_ERROR' }; }
}
export function cardErrorText(status: CardCheck['status']): string {
  switch (status) {
    case 'NO_CARD': return 'Nu am primit cardul. Apropie cardul de cititor și încearcă din nou.';
    case 'MISMATCH': return 'Cardul nu este al tău. Contul nu a fost deschis.';
    case 'NO_CARD_LINKED': return 'Nu ai încă un card asociat. Intră o dată pe la poartă cu cardul.';
    case 'BUSY': return 'Cititorul este ocupat la poartă. Încearcă din nou.';
    default: return 'Cititorul de carduri nu este disponibil.';
  }
}

/** Unblocks the participant's NFC card at the gate (kiosk, after the safety code). */
export async function unblockCard(uid: string): Promise<{ ok: boolean; card?: string | null; error?: string }> {
  try { return await call('/gate/unblock', { method: 'POST', body: JSON.stringify({ uid }) }, 6000); } catch { return { ok: false, error: 'Poarta nu răspunde.' }; }
}

/** Blocks the participant's real NFC card at the gate (face and QR keep working). */
export async function blockCard(uid: string): Promise<{ ok: boolean; card?: string | null; error?: string }> {
  try { return await call('/gate/block', { method: 'POST', body: JSON.stringify({ uid }) }, 6000); } catch { return { ok: false, error: 'Poarta nu răspunde.' }; }
}

export async function gateEvents(after: number): Promise<{ events: GateEvent[]; state: GateState; last: number } | null> {
  try { return await call('/gate/events?after=' + after, undefined, 4000); } catch { return null; }
}

export function faceErrorText(status: FaceResultStatus): string {
  switch (status) {
    case 'SPOOF': return 'Nu am putut verifica prezența. Folosește QR-ul sau cardul.';
    case 'TOO_CLOSE': return 'Fă un pas înapoi (50–66 cm).';
    case 'NO_FACE': return 'Nu îți văd fața. Privește camera, la 50–66 cm.';
    case 'UNCERTAIN':
    case 'NO_MATCH': return 'Nu te-am recunoscut. Folosește QR-ul sau cardul.';
    case 'BUSY': return 'Camera este ocupată la poartă. Încearcă din nou peste câteva secunde.';
    case 'CAMERA_ERROR': return 'Camera nu este disponibilă.';
    case 'NO_QR': return 'Nu am văzut niciun cod QR. Ține codul la 30–50 cm de camera 3D și încearcă din nou.';
    case 'INVALID_QR': return 'Codul QR nu este un bilet FacePass valid.';
    default: return '';
  }
}

/** Gate screen texts (ASCII on the TFT) → messages for the live mirror. */
const GATE_TEXT: Record<string, string> = {
  'Card necesar': 'Nu te-am recunoscut. Apropie cardul de cititor.',
  'Card necunoscut': 'Card necunoscut.',
  'Bilet invalid': 'Bilet invalid.',
  'Deja in interior': 'Acces refuzat · deja în interior.',
  'Card blocat': 'Brățară blocată. Folosește fața sau QR-ul.',
  'Verificare esuata': 'Nu te-am putut verifica. Încearcă din nou.',
  'Inregistrare esuata': 'Înregistrarea feței nu a reușit. Încearcă din nou.',
  'Eroare sistem': 'Eroare la poartă. Încearcă din nou.',
  'Poza/ecran detectat!': 'Poză sau ecran detectat. Acces refuzat.',
  'Fata nu corespunde!': 'Fața nu corespunde titularului cardului.',
  'Card gresit': 'Cardul nu corespunde. Acces refuzat.',
  'Card furat!': 'Card raportat pierdut sau furat. Alarmă declanșată.',
};
export function gateText(text: string): string { return GATE_TEXT[text] ?? text; }

/** Polls /health while mounted (null = service unreachable or not configured). */
export function useFaceHealth(enabled = true, everyMs = 5000): FaceHealth | null | undefined {
  const [health, setHealth] = useState<FaceHealth | null | undefined>(undefined);
  useEffect(() => {
    if (!faceServiceEnabled || !enabled) return;
    let alive = true;
    const tick = async () => { const h = await faceServiceStatus(); if (alive) setHealth(h); };
    void tick();
    const t = setInterval(tick, everyMs);
    return () => { alive = false; clearInterval(t); };
  }, [enabled, everyMs]);
  return health;
}

/** Live mirror of the physical gate: current state, updated every `everyMs`. */
export function useGateMirror(everyMs = 700): GateState | null {
  const [state, setState] = useState<GateState | null>(null);
  useEffect(() => {
    if (!faceServiceEnabled) return;
    let alive = true;
    let last = 0;
    const tick = async () => {
      const r = await gateEvents(last);
      if (!alive) return;
      if (!r) { setState(null); return; }
      last = r.last;
      setState({ ...r.state, state: r.state.state.replace(/^STATE_/, '') });   // poarta: „STATE_SUCCESS” → „SUCCESS”
    };
    void tick();
    const t = setInterval(tick, everyMs);
    return () => { alive = false; clearInterval(t); };
  }, [everyMs]);
  return state;
}

/** One decision taken by the physical gate (camera + NFC). */
export type GateDecision = {
  id: number; ts: number; event: string; granted: boolean; exit: boolean; name: string;
  method: 'Față' | 'Card' | 'Card + față' | 'Manual' | string; reason: string; similarity: number | null; participant_id: number | null;
  uid: string | null;
};
export type InsidePerson = { participant_id: number; name: string; uid: string | null };

export async function gateLog(): Promise<{ log: GateDecision[]; inside: InsidePerson[] } | null> {
  try { return await call('/gate/log', undefined, 4000); } catch { return null; }
}

/** Marks an exit at the gate (anti-passback: the person can enter again afterwards). */
export async function markExit(participantId: number): Promise<{ ok: boolean; name?: string; face_deleted?: boolean; error?: string }> {
  try {
    return await call('/gate/exit', { method: 'POST', body: JSON.stringify({ participant_id: participantId }) });
  } catch {
    return { ok: false, error: 'Poarta nu răspunde.' };
  }
}

/** Live gate log + who is inside, refreshed every `everyMs`. */
export function useGateLog(everyMs = 1500) {
  const [data, setData] = useState<{ log: GateDecision[]; inside: InsidePerson[] } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!faceServiceEnabled) return;
    let alive = true;
    const load = async () => { const r = await gateLog(); if (alive) setData(r); };
    void load();
    const t = setInterval(load, everyMs);
    return () => { alive = false; clearInterval(t); };
  }, [everyMs, tick]);
  return { data, refresh: () => setTick(n => n + 1) };
}

const STREAM = (import.meta.env['VITE_CAMERA_STREAM_URL'] as string | undefined) || ':8080/stream';

/** Live MJPEG of the gate camera (face framing + distance guidance drawn on the device; nothing is stored). */
export function cameraStreamUrl(): string {
  if (STREAM.startsWith(':') && typeof window !== 'undefined') return `${window.location.protocol}//${window.location.hostname}${STREAM}`;
  return STREAM;
}

// ---------------------------------------------------------------- coduri QR (citite de camera 3D a porții)
export type QrTicket = { ok: boolean; name?: string; ticket_code?: string; payload?: string; existing?: boolean; has_face?: boolean; error?: string };
export type QrLastRead = { enabled: boolean; valid?: boolean; code?: string | null; name?: string | null; text?: string; age_s?: number };

/** Creates (or reuses, for an existing name) a FacePass ticket and returns its signed QR payload. */
export async function createQrTicket(name: string): Promise<QrTicket> {
  try { return await call('/qr/create', { method: 'POST', body: JSON.stringify({ name }) }, 8000); } catch { return { ok: false, error: 'Poarta nu răspunde.' }; }
}

/** The signed FacePass QR for a participant's ticket (the one the gate's 3D camera accepts), fetched from the board. */
export function useBoardTicketQr(name: string | undefined, enabled: boolean) {
  const [payload, setPayload] = useState<string | null>(null);
  useEffect(() => {
    setPayload(null);
    if (!enabled || !faceServiceEnabled || !name) return;
    let alive = true;
    void createQrTicket(name).then(r => { if (alive && r.ok && r.payload) setPayload(r.payload); });
    return () => { alive = false; };
  }, [name, enabled]);
  return payload;
}

/** Last QR code the gate's 3D camera read (polled). */
export function useQrLastRead(everyMs = 700) {
  const [data, setData] = useState<QrLastRead | null>(null);
  useEffect(() => {
    if (!faceServiceEnabled) return;
    let alive = true;
    const load = async () => { try { const r = await call<QrLastRead>('/qr/last', undefined, 4000); if (alive) setData(r); } catch { if (alive) setData(null); } };
    void load();
    const t = setInterval(load, everyMs);
    return () => { alive = false; clearInterval(t); };
  }, [everyMs]);
  return data;
}
