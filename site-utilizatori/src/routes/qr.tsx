import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Camera, Check, QrCode, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cameraStreamUrl, createQrTicket, faceServiceEnabled, useQrLastRead, type QrTicket } from '@/features/facepass/face-client';

export const Route = createFileRoute('/qr')({
  head: () => ({ meta: [{ title: 'Cod QR — FacePass' }, { name: 'description', content: 'Generează un cod QR FacePass și arată-l camerei 3D de la poartă.' }] }),
  component: QrPage,
});

function QrPage() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<QrTicket | null>(null);
  const last = useQrLastRead();
  const generate = async () => {
    setBusy(true);
    setTicket(await createQrTicket(name));
    setBusy(false);
  };
  return (
    <main className="site-width workspace">
      <div className="mb-8">
        <p className="eyebrow mb-3">Bilet cu cod QR · Poarta A</p>
        <h1 className="font-display text-3xl font-black uppercase tracking-tight sm:text-4xl">Generator de cod QR</h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">Scrie numele, generează codul și arată-l camerei 3D de la poartă (la 30–50 cm). Prima dată poarta îți salvează fața; după aceea codul QR trebuie să fie însoțit de aceeași față, altfel pornește alarma.</p>
      </div>
      {!faceServiceEnabled ? (
        <p className="text-sm text-muted-foreground">Serviciul porții nu e configurat în acest site.</p>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
          <section className="rounded-[28px] border border-border bg-card p-7">
            <label className="form-label mb-3 block" htmlFor="qr-name">Nume</label>
            <div className="flex gap-3">
              <input id="qr-name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && name.trim().length > 1) void generate(); }} placeholder="ex. Popescu Maria" className="h-12 flex-1 rounded-2xl border border-border bg-background px-4 text-[15px]" maxLength={120} />
              <Button className="h-12 rounded-full px-6 font-semibold" disabled={busy || name.trim().length < 2} onClick={() => void generate()}><QrCode />{busy ? 'Se generează…' : 'Generează'}</Button>
            </div>
            {ticket && !ticket.ok && <p className="mt-4 text-sm text-destructive" role="alert">{ticket.error}</p>}
            {ticket?.ok && ticket.payload && (
              <div className="mt-7 flex flex-col items-center text-center">
                <div className="rounded-3xl bg-white p-5"><QRCodeSVG value={ticket.payload} size={280} level="L" marginSize={2} /></div>
                <p className="mt-4 text-xl font-semibold">{ticket.name}</p>
                <p className="font-mono text-sm text-muted-foreground">{ticket.ticket_code}</p>
                <p className="mt-2 text-sm text-muted-foreground">{ticket.existing ? 'Participant existent' : 'Bilet nou creat'} · {ticket.has_face ? 'fața e deja salvată: la poartă se verifică' : 'fața se salvează la prima trecere'}</p>
              </div>
            )}
          </section>
          <section className="rounded-[28px] border border-border bg-card p-7">
            <p className="subtle-label mb-3 flex items-center gap-2"><Camera size={16} />Ce citește camera 3D acum</p>
            <div className="overflow-hidden rounded-2xl bg-black"><img src={cameraStreamUrl()} alt="Imaginea live a camerei 3D" className="aspect-[4/3] w-full object-contain" /></div>
            <div className="mt-5" role="status">
              {!last?.enabled ? <p className="text-sm text-muted-foreground">Cititorul QR al porții nu răspunde.</p>
                : !last.text ? <p className="text-sm text-muted-foreground">Niciun cod citit încă. Ține codul în fața camerei.</p>
                : (
                  <div className="flex items-start gap-3">
                    <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${last.valid ? 'bg-success' : 'bg-destructive'} text-ink`}>{last.valid ? <Check size={18} /> : <X size={18} />}</span>
                    <div>
                      <p className="font-semibold">{last.valid ? (last.name ?? 'Cod valid, participant negăsit') : 'Cod QR care nu e FacePass'}</p>
                      <p className="font-mono text-xs text-muted-foreground">{last.valid ? last.code : last.text}</p>
                      <p className="text-xs text-muted-foreground">citit acum {last.age_s ?? 0} s</p>
                    </div>
                  </div>
                )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
