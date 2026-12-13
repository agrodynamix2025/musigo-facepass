// Comunicarea cu placa FacePass (Arduino VENTUNO Q) din rețeaua Wi-Fi.
// Site-ul (personal) folosește cheia stației; aplicația (participanți) folosește tokenul biletului.

export type Zone = 'poarta' | 'chiosc' | 'bar' | 'scena' | 'afara';

export type TicketType = { id: string; name: string; detail: string; price: number };
export type Extra = TicketType & { credit?: number };
export type Product = TicketType;
export type Catalog = {
  tickets: TicketType[]; extras: Extra[]; products: Product[]; zones: Record<Zone, string>;
  festival: { name: string; dates: string; place: string };
};

export type Tx = { id: number; amount: number; kind: 'topup' | 'purchase'; items: { name: string; qty: number; price: number }[]; station: string; ts: number };

export type Person = {
  pid: number; uid: string; name: string; inside: boolean; zone: Zone | null; zone_name: string | null;
  seen_ts: number | null; first_in: number | null; last_in: number | null; entries: number;
  ticket: string | null; method: 'qr' | 'nfc' | null; card: string | null; blocked: boolean;
  has_face: boolean; balance: number; app: boolean; zone_estimated?: boolean;
};
export type Stats = {
  inside: number; came: number; registered: number; app_tickets: number; zones: Record<Zone, number>;
  zone_names: Record<Zone, string>; sales_total: number; sales_count: number;
};
export type GateDecision = {
  id: number; ts: number; event: string; granted: boolean; exit: boolean; name: string; method: string;
  reason: string; similarity: number | null; participant_id: number | null; uid: string | null;
};
export type GateLog = { log: GateDecision[]; inside: { participant_id: number; name: string; uid: string }[] };
export type GateState = { state: 'IDLE' | 'SCANNING' | 'SUCCESS' | 'ERROR' | 'FRAUD' | string; text: string };
export type Health = { camera: boolean; depth: boolean; enrolled: number; gate: GateState; busy: boolean };
export type IdentifyStatus = 'MATCH' | 'UNCERTAIN' | 'NO_MATCH' | 'NO_FACE' | 'SPOOF' | 'TOO_CLOSE' | 'CAMERA_ERROR' | 'BUSY' | 'OFFLINE';
export type Identify = { status: IdentifyStatus; uid?: string; name?: string; inside?: boolean; card_blocked?: boolean; similarity?: number; ms?: number };
export type Account = Person & { transactions: Tx[] };
export type QrLast = { enabled: boolean; valid?: boolean; code?: string | null; name?: string | null; text?: string; age_s?: number };

export type Me = {
  uid: string; name: string; email: string; ticket_code: string; type: TicketType; method: 'qr' | 'nfc';
  extras: Extra[]; price: number; selfie: boolean; id_photo: boolean; ready: boolean; qr: string | null;
  inside: boolean; blocked: boolean; card: string | null; has_face: boolean; zone: Zone | null; zone_name: string | null;
  balance: number; transactions: Tx[];
};

export class ApiError extends Error {}

type Opts = { base: string; key?: string; token?: string | null; timeoutMs?: number };

export async function request<T>(path: string, o: Opts, body?: unknown): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 12_000);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (o.key) headers['X-Station-Key'] = o.key;
  if (o.token) headers['X-Ticket-Token'] = o.token;
  try {
    const r = await fetch(o.base + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) throw new ApiError(data.error || `Eroare ${r.status}`);
    return data as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError('Placa FacePass nu răspunde. Ești în aceeași rețea Wi-Fi?');
  } finally {
    clearTimeout(t);
  }
}

export const zoneLabel: Record<Zone, string> = {
  poarta: 'Poarta A', chiosc: 'Chioșc', bar: 'Bar', scena: 'Scena principală', afara: 'În afara festivalului',
};

export const money = (n: number) => `${n.toLocaleString('ro-RO')} lei`;

export function ago(ts: number | null | undefined): string {
  if (!ts) return '—';
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 45) return 'acum câteva secunde';
  if (s < 3600) return `acum ${Math.round(s / 60)} min`;
  if (s < 86400) return `acum ${Math.round(s / 3600)} h`;
  return new Date(ts * 1000).toLocaleDateString('ro-RO');
}

export const clock = (ts: number | null | undefined) =>
  ts ? new Date(ts * 1000).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }) : '—';

export const identifyText: Record<IdentifyStatus, string> = {
  MATCH: 'Te-am recunoscut.',
  UNCERTAIN: 'Nu sunt sigur că ești tu. Privește drept în cameră și încearcă din nou.',
  NO_MATCH: 'Nu te-am găsit. Intră o dată la poartă cu biletul ca să-ți fie salvată fața.',
  NO_FACE: 'Nu se vede nicio față. Stai la 50–80 cm de cameră.',
  SPOOF: 'Am detectat o poză sau un ecran. Folosește fața reală.',
  TOO_CLOSE: 'Ești prea aproape. Fă un pas înapoi.',
  CAMERA_ERROR: 'Camera 3D nu răspunde.',
  BUSY: 'Camera e ocupată la poartă. Mai încearcă peste câteva secunde.',
  OFFLINE: 'Placa FacePass nu răspunde.',
};
