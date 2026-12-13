import { useEffect, useRef, useState } from 'react';
import { request, type Account, type GateLog, type Health, type Identify, type Person, type QrLast, type Stats, type Catalog, type GateState } from '@shared/api';

// Site-ul rulează pe placă (sau pe un laptop din aceeași rețea): serviciul porții e pe același host, portul 8000.
const KEY = (import.meta.env['VITE_STATION_KEY'] as string | undefined) ?? '';
const BASE = (import.meta.env['VITE_BOARD_URL'] as string | undefined) || (typeof window !== 'undefined' ? `${location.protocol}//${location.hostname}:8000` : '');
const o = (timeoutMs?: number) => ({ base: BASE, key: KEY, timeoutMs });

export const board = {
  health: () => request<Health>('/health', o(4000)),
  stats: () => request<Stats>('/eco/stats', o(4000)),
  people: () => request<{ people: Person[] }>('/eco/people', o(5000)).then(r => r.people),
  catalog: () => request<Catalog>('/eco/catalog', o(4000)),
  account: (uid: string) => request<Account>(`/eco/account?uid=${encodeURIComponent(uid)}`, o(5000)),
  gateLog: () => request<GateLog>('/gate/log', o(4000)),
  events: (after: number) => request<{ state: GateState; last: number }>(`/gate/events?after=${after}`, o(4000)),
  exit: (participant_id: number) => request<{ ok: boolean; name: string; face_deleted: boolean }>('/gate/exit', o(), { participant_id }),
  block: (uid: string) => request<{ ok: boolean }>('/gate/block', o(), { uid }),
  unblock: (uid: string) => request<{ ok: boolean }>('/gate/unblock', o(), { uid }),
  hold: (seconds: number) => request<{ ok: boolean }>('/hold', o(4000), { seconds }),
  identify: (purpose: 'kiosk' | 'payment', station_id: string) =>
    request<Identify>('/identify', o(45_000), { purpose, station_id }).catch((): Identify => ({ status: 'OFFLINE' })),
  charge: (uid: string, items: { id: string; qty: number }[], station: string) =>
    request<{ ok: boolean; total: number; balance: number; name: string }>('/eco/charge', o(), { uid, items, station }),
  topup: (uid: string, amount: number, station: string) => request<{ ok: boolean; balance: number }>('/eco/topup', o(), { uid, amount, station }),
  qrCreate: (name: string) => request<{ ok: boolean; name: string; ticket_code: string; payload: string; existing: boolean; has_face: boolean }>('/qr/create', o(), { name }),
  qrLast: () => request<QrLast>('/qr/last', o(4000)),
};

export const cameraUrl = () => `${location.protocol}//${location.hostname}:8080/stream`;

/** Polls `fn` every `ms`; returns the last value (null while loading or when the board is unreachable). */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [offline, setOffline] = useState(false);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try { const r = await fnRef.current(); if (alive) { setData(r); setOffline(false); } }
      catch { if (alive) setOffline(true); }
    };
    void load();
    const t = setInterval(load, ms);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, tick, ...deps]);
  return { data, offline, refresh: () => setTick(n => n + 1) };
}
