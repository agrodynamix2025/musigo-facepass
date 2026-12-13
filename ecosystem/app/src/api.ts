import { request, type Catalog, type Me, type Zone } from '@shared/api';

// Adresa plăcii FacePass din rețeaua Wi-Fi. În APK pagina e servită local, deci adresa e fixă (modificabilă în Cont).
const FALLBACK = (import.meta.env['VITE_BOARD_URL'] as string | undefined) || 'http://10.230.226.139:8000';
const fromPage = () => (location.protocol === 'http:' && location.hostname !== 'localhost' && !import.meta.env['VITE_BOARD_URL'] ? `http://${location.hostname}:8000` : FALLBACK);

export const server = {
  get: () => localStorage.getItem('fp.server') || fromPage(),
  set: (url: string) => localStorage.setItem('fp.server', url.replace(/\/+$/, '')),
};
export const session = {
  token: () => localStorage.getItem('fp.token'),
  save: (t: string) => localStorage.setItem('fp.token', t),
  clear: () => localStorage.removeItem('fp.token'),
};

const o = (timeoutMs?: number) => ({ base: server.get(), token: session.token(), timeoutMs });

export const app = {
  catalog: () => request<Catalog>('/app/catalog', o(6000)),
  me: () => request<Me>('/app/me', o(6000)),
  buy: (b: { name: string; email: string; type: string; method: 'qr' | 'nfc'; extras: string[]; consent: boolean }) =>
    request<Me & { token: string }>('/app/tickets', o(), b),
  selfie: (image: string) => request<Me>('/app/selfie', o(30_000), { image }),
  idPhoto: (image: string) => request<Me>('/app/id-photo', o(30_000), { image }),
  block: () => request<Me>('/app/block', o(), {}),
  unblock: () => request<Me>('/app/unblock', o(), {}),
  topup: (amount: number) => request<Me>('/app/topup', o(), { amount }),
  order: (items: { id: string; qty: number }[]) => request<Me & { pickup: string; total: number }>('/app/order', o(), { items }),
  map: () => request<{ zones: Record<Zone, number>; zone_names: Record<Zone, string>; inside: number; me: Zone | null }>('/app/map', o(6000)),
};

/** Reads a photo file, scales it to max 1280 px and returns a JPEG data URL. */
export function photoToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Poza nu poate fi citită')); };
    img.src = url;
  });
}
