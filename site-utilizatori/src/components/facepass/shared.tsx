import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { ArrowRight, ScanFace, QrCode, CircleCheck, AlertCircle, Menu, X, ShieldCheck, ArrowUpRight, LogOut, CreditCard, DoorOpen, ArrowLeft, Home } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { useFacePass } from '@/features/facepass/store';
import { methodNames, money, type Method } from '@/features/facepass/simulation';
import { cn } from '@/lib/utils';
import { cameraStreamUrl, faceServiceEnabled, useFaceHealth } from '@/features/facepass/face-client';

/** Identification methods exposed in the UI. NFC/hardware are out of scope for now. */
export const uiMethods = ['face', 'qr'] as const satisfies readonly Method[];

/** The four FacePass interfaces, in the order a participant meets them. */
export const interfaces = [
  {
    to: '/aplicatie', name: 'Aplicația ta', detail: 'Totul începe de acasă.', number: '01', icon: ShieldCheck,
    where: 'Pe telefon, înainte de festival',
    long: 'Îți creezi contul cu codul biletului și îl pregătești de acasă. Aici ai biletul cu cod QR, soldul și istoricul.',
    points: ['Creezi contul cu biletul tău', 'Vezi biletul și codul QR', 'Alimentezi soldul și vezi plățile', 'Alegi dacă folosești fața — sau retragi acordul'],
  },
  {
    to: '/intrare', name: 'Intrare festival', detail: 'Mai puține cozi. Mai multă muzică.', number: '02', icon: DoorOpen,
    where: 'La porțile festivalului',
    long: 'Ecranul de la stand: te uiți în cameră sau scanezi codul QR, iar biletul se verifică automat într-o secundă.',
    points: ['Intri cu fața sau cu codul QR', 'Biletul se verifică automat', 'Nu poți intra de două ori fără să ieși', 'Dacă sistemul nu e sigur, îți cere QR-ul'],
  },
  {
    to: '/plata', name: 'Terminal de plată', detail: 'Un gest. O plată. Înapoi la festival.', number: '03', icon: CreditCard,
    where: 'La bar, standuri și magazine',
    long: 'Barmanul adaugă produsele, iar tu vezi comanda live pe ecranul tău. Plătești din sold doar când apeși Accept.',
    points: ['Vezi comanda în timp real', 'Te identifici cu fața sau cu QR-ul', 'Nimic nu se scade fără Accept', 'Vezi soldul nou imediat'],
  },
  {
    to: '/chiosc', name: 'Chioșc', detail: 'Contul tău, sub control', number: '04', icon: ScanFace,
    where: 'Chioșcuri amplasate prin festival',
    long: 'Apeși Start, te identifici și îți vezi contul. Dacă ți-ai pierdut brățara sau ți-a fost furată, o blochezi pe loc.',
    points: ['Camera pornește doar la Start', 'Vezi soldul, plățile, intrările și ieșirile', 'Blochezi brățara pierdută sau furată', 'Sesiunea se închide singură'],
  },
] as const;

/** Logical parent of each page, used by the Back button (not browser history). */
const parentOf = (pathname: string): { to: '/' | '/incepe'; label: string } =>
  pathname === '/incepe' ? { to: '/', label: 'Acasă' } : { to: '/incepe', label: 'Meniu' };

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" aria-label="FacePass — pagina principală" className={cn('flex items-center gap-2.5 text-foreground', light && 'text-inverse')}>
      <svg viewBox="0 0 24 24" className="size-[22px]" aria-hidden>
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4" />
        <circle cx="12" cy="12" r="3.2" fill="var(--primary)" />
      </svg>
      <span className="font-display text-[16px] font-black tracking-[-0.02em] uppercase">Facepass</span>
    </Link>
  );
}

export function TopStrip() {
  return (
    <div className="top-strip">
      <div className="site-width">
        <span>Prototip</span>
        <span aria-hidden>·</span>
        <span className="font-semibold">Mod simulare</span>
        <span aria-hidden className="hide-sm">·</span>
        <span className="hide-sm">Fără camere reale · fără date biometrice</span>
      </div>
    </div>
  );
}

export function Header() {
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: s => s.location.pathname });
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  const current = interfaces.find(i => i.to === pathname);
  const title = current?.name ?? (pathname === '/incepe' ? 'Meniu' : undefined);
  return (
    <header className="site-header">
      <div className="site-width flex h-[72px] items-center justify-between gap-6">
        <Logo />
        <nav className="hidden lg:flex flex-1 items-center justify-center gap-9" aria-label="Navigare principală">
          {interfaces.map(i => (
            <Link key={i.to} to={i.to} className="main-link" data-active={pathname === i.to}>
              {i.name}
            </Link>
          ))}
        </nav>
        <Button asChild className="h-10 rounded-full bg-foreground px-5 text-[14px] font-medium text-white hover:bg-foreground/90">
          <Link to="/incepe">Începe</Link>
        </Button>
      </div>
      {/* Always-visible categories on small screens (no hidden menu). */}
      <nav className="site-width -mt-2 grid grid-cols-2 gap-2 pb-3 sm:grid-cols-4 lg:hidden" aria-label="Navigare principală mobilă">
        {interfaces.map(i => (
          <Link key={i.to} to={i.to} className="truncate rounded-full border border-border px-3 py-2 text-center text-[13px] text-muted-foreground data-[active=true]:border-foreground data-[active=true]:bg-foreground data-[active=true]:text-white" data-active={pathname === i.to}>
            {i.name}
          </Link>
        ))}
      </nav>
      {title && <PageNav title={title} />}
    </header>
  );
}

/** Back (to the logical parent page) + Home, shown on the menu and every interface page. */
export function PageNav({ title }: { title: string }) {
  const pathname = useRouterState({ select: s => s.location.pathname });
  const parent = parentOf(pathname);
  return (
    <div className="page-nav">
      <div className="site-width flex h-12 items-center gap-2">
        <Link to={parent.to} className="nav-btn" aria-label={`Înapoi la ${parent.label}`}><ArrowLeft size={15} />Înapoi{parent.to === '/incepe' ? ' la meniu' : ''}</Link>
        <Link to="/" className="nav-btn" aria-label="Acasă"><Home size={15} />Acasă</Link>
        <span className="ml-3 hidden text-sm text-muted-foreground md:inline">
          <Link to="/" className="hover:text-foreground">FacePass</Link>
          {pathname !== '/incepe' && <> / <Link to="/incepe" className="hover:text-foreground">Meniu</Link></>}
          {' / '}<span className="text-foreground">{title}</span>
        </span>
        <span className="pill ml-auto"><span className="status-dot" /> Simulare</span>
      </div>
    </div>
  );
}

/** Physical screen mockup (kiosk, entry stand, POS) so interfaces read as real devices. */
export function DeviceFrame({ children, label, className, screenClassName, stand = false }: { children: ReactNode; label?: string; className?: string; screenClassName?: string; stand?: boolean }) {
  return (
    <div className={className}>
      <div className="device h-full">
        <span className="device-cam" aria-hidden />
        <div className={cn('device-screen', screenClassName)}>{children}</div>
      </div>
      {stand && <div className="device-stand" aria-hidden />}
      {label && <p className="device-label">{label}</p>}
    </div>
  );
}

/** Operator/simulation controls, visually separated from the device screen. */
export function DemoPanel({ children, title = 'Control simulare', live = false }: { children: ReactNode; title?: string; live?: boolean }) {
  return (
    <section className="demo-panel" aria-label={title}>
      <div className="demo-panel-title">{live ? <span className="pill pill-ok mr-2">Live</span> : <span className="simulation-badge">Demo</span>}{title}{live ? '' : ' · nu face parte din ecranul real'}</div>
      {children}
    </section>
  );
}

export function Clock() {
  const [now, setNow] = useState<string>('');
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }));
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, []);
  return <span className="num">{now}</span>;
}

export function Footer() {
  return (
    <footer className="border-t border-border">
      <div className="site-width py-7 flex flex-wrap justify-between gap-4 items-center">
        <Logo />
        <p className="subtle-label">© 2026 FacePass · Mai aproape de experiență</p>
        <span className="subtle-label flex gap-2 items-center"><ShieldCheck size={14} /> Confidențialitate prin alegere</span>
      </div>
    </footer>
  );
}

export function PageHeading({ eyebrow, title, subtitle, children }: { eyebrow: string; title: string; subtitle: string; children?: ReactNode }) {
  return (
    <div className="page-heading">
      <div className="max-w-3xl">
        <p className="eyebrow mb-4">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="text-muted-foreground mt-5 text-[15px] md:text-base leading-relaxed max-w-xl">{subtitle}</p>
      </div>
      <div className="flex items-center gap-3">{children}<span className="simulation-badge"><span className="size-1.5 rounded-full bg-ink" /> Simulare</span></div>
    </div>
  );
}

export function MethodPicker({ value, onChange, methods = uiMethods }: { value: Method; onChange: (value: Method) => void; methods?: readonly Method[] }) {
  return (
    <div className="method-picker" role="group" aria-label="Metodă de identificare">
      {methods.map(method => {
        const Icon = method === 'face' ? ScanFace : QrCode;
        return (
          <button key={method} type="button" onClick={() => onChange(method)} aria-pressed={value === method}>
            <Icon size={16} />{methodNames[method]}
          </button>
        );
      })}
    </div>
  );
}

export function ParticipantSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { participants } = useFacePass();
  return (
    <label className="form-label">
      Participant demonstrativ
      <select className="field" value={value} onChange={e => onChange(e.target.value)}>
        {participants.map(p => <option key={p.id} value={p.id}>{p.name}{!p.consent ? ' · fără acord facial' : ''}</option>)}
      </select>
    </label>
  );
}

export function CameraPanel({ method, scanning = false, idle = false, done = false }: { method: Method; scanning?: boolean; idle?: boolean; done?: boolean }) {
  const real = faceServiceEnabled && method === 'face';
  const health = useFaceHealth(real);
  const offline = real && health === null;
  const [streamFailed, setStreamFailed] = useState(false);
  useEffect(() => { if (health) setStreamFailed(false); }, [health]);
  const live = real && !!health && !streamFailed;
  return (
    <div className={cn('camera-panel', scanning && 'is-scanning', idle && 'is-idle', done && 'is-done', live && 'is-live')}>
      {live && <img className="camera-live" src={cameraStreamUrl()} alt="Imaginea live a camerei porții" onError={() => setStreamFailed(true)} />}
      <div className="camera-top">
        <span className="flex items-center gap-2">
          <span className={cn('size-1.5 rounded-full', scanning ? 'bg-primary animate-pulse' : done ? 'bg-success' : 'bg-muted-foreground')} />
          {real
            ? (offline ? 'Camera nu este disponibilă' : scanning ? 'Verificare live · 3D' : done ? 'Verificat' : health ? 'Cameră reală · conectată' : 'Se conectează…')
            : scanning ? 'Verificare simulată' : done ? 'Verificat' : idle ? 'În așteptare' : 'Cameră simulată'}
        </span>
        <span>FP · {method === 'face' ? 'FACE' : 'QR'}</span>
      </div>
      <div className="camera-frame">
        <span className="scan-corner tl" /><span className="scan-corner tr" /><span className="scan-corner bl" /><span className="scan-corner br" />
        {live ? null : method === 'face' ? (
          <svg viewBox="0 0 200 240" className="face-silhouette" aria-label="Siluetă facială demonstrativă">
            <path d="M45 237c0-44 22-61 55-61s55 17 55 61" />
            <path d="M100 28c-32 0-44 25-42 58l5 39c3 28 20 45 37 45s34-17 37-45l5-39c2-33-10-58-42-58Z" />
            <path className="face-feature" d="M78 92h9m26 0h9m-22 9-5 23h10m-19 20q14 9 28 0" />
          </svg>
        ) : (
          <QrCode className={cn('size-24 transition-colors', scanning || done ? 'text-primary' : 'text-camera-detail')} strokeWidth={1} />
        )}
        {scanning && <div className="scan-line" />}
      </div>
      {scanning && <div className="scan-progress" />}
      <div className="camera-bottom">
        <span>{real ? 'Stai la 50–66 cm de cameră' : method === 'face' ? 'Identificare facială' : 'Scaner QR'}</span>
        <span>Nicio imagine salvată</span>
      </div>
    </div>
  );
}

export function Scanner({ method, onComplete, disabled = false, label = 'Pornește simularea' }: { method: Method; onComplete: () => void; disabled?: boolean; label?: string }) {
  const [scanning, setScanning] = useState(false);
  const [done, setDone] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timeout.current) clearTimeout(timeout.current); }, []);
  const run = () => {
    setScanning(true);
    setDone(false);
    timeout.current = setTimeout(() => {
      setScanning(false);
      setDone(true);
      onComplete();
    }, 1100);
  };
  return (
    <>
      <CameraPanel method={method} scanning={scanning} idle={!scanning && !done} done={done && !scanning} />
      <Button size="lg" className="w-full h-14 mt-5 rounded-full font-mono text-[12px] uppercase tracking-[0.12em]" disabled={scanning || disabled} onClick={run}>
        {method === 'face' ? <ScanFace /> : <QrCode />}
        {scanning ? 'Se verifică…' : label}
        {!scanning && <ArrowRight className="ml-auto" />}
      </Button>
      <p className="subtle-label text-center mt-3 normal-case tracking-normal font-sans text-xs">Simulare digitală. Nu se capturează imagini sau date biometrice.</p>
    </>
  );
}

export function Notice({ error = false, children }: { error?: boolean; children: ReactNode }) {
  const Icon = error ? AlertCircle : CircleCheck;
  return (
    <div role={error ? 'alert' : 'status'} className={cn('notice', error && 'notice-error')}>
      <Icon size={20} className="shrink-0 mt-px" />
      <div>{children}</div>
    </div>
  );
}

export function Ticket({ name, ticket, compact = false, qr = null }: { name: string; ticket: string; compact?: boolean; qr?: string | null }) {
  return (
    <div className={cn('festival-ticket', compact && 'p-5')}>
      <div className="relative flex justify-between gap-3 items-start">
        <div>
          <p className="font-mono text-[10.5px] tracking-[0.14em] uppercase text-ink/60">Festival pass · 2026</p>
          <h3 className="display text-[40px] mt-3">Day &amp;<br />Night.</h3>
        </div>
        <ArrowUpRight size={26} className="text-ink" />
      </div>
      <p className="relative font-mono text-[11px] tracking-[0.12em] uppercase text-ink/60 mt-4">17–19 iulie · Cluj-Napoca</p>
      <div className="ticket-perforation" />
      <div className="relative flex justify-between items-end gap-4">
        <div>
          <p className="text-lg font-semibold">{name}</p>
          <p className="text-ink/60 text-sm mt-1">General Access · 3 zile</p>
          <p className="font-mono text-ink/50 text-[11px] mt-5">{ticket}</p>
        </div>
        <div className="qr-paper border border-ink/10">
          <QRCodeSVG value={qr ?? `facepass-demo:${ticket}`} size={84} bgColor="var(--qr-background)" fgColor="var(--qr-foreground)" />
        </div>
      </div>
      <div className="relative flex justify-between mt-5 font-mono text-[10.5px] tracking-[0.12em] uppercase">
        <span className="flex items-center gap-1.5"><CircleCheck size={13} /> Bilet activ</span>
        <span className="text-ink/50">{qr ? 'Cod valid la poarta 3D' : 'Bilet demonstrativ'}</span>
      </div>
    </div>
  );
}

export function Balance({ balance, children }: { balance: number; children?: ReactNode }) {
  return (
    <div className="balance-band">
      <div>
        <p className="eyebrow">Sold disponibil</p>
        <p className="num font-display text-5xl font-extrabold tracking-tight mt-3">{money(balance)} <span className="text-xl font-semibold text-muted-foreground">lei</span></p>
      </div>
      {children}
    </div>
  );
}

export function SessionExit({ onClick }: { onClick: () => void }) {
  return <Button variant="outline" className="rounded-full h-11 px-5 font-mono text-[11px] uppercase tracking-[0.12em]" onClick={onClick}><LogOut />Încheie sesiunea</Button>;
}
