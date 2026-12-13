import { createFileRoute } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Ticket as TicketIcon, Wallet, ShieldCheck, ScanFace, Plus, UserRound, CircleCheck, QrCode, LockKeyhole, Check, LogOut, Loader2, Database } from 'lucide-react';
import { createUserWithEmailAndPassword, GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, signOut, updateProfile } from 'firebase/auth';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Balance, Notice, PageHeading, Scanner, Ticket } from '@/components/facepass/shared';
import { TopUpPanel } from '@/components/facepass/top-up-panel';
import { useLiveBalance } from '@/features/facepass/use-live-balance';
import { EntryHistory, TransactionHistory } from '@/components/facepass/history';
import { useFacePass } from '@/features/facepass/store';
import { money } from '@/features/facepass/simulation';
import { newTicketCode } from '@/features/facepass/participant-doc';
import { ensureParticipantDoc, writeParticipantPatch } from '@/features/facepass/cloud';
import { authErrorText, firestoreErrorText, getFirebaseAuth, getFirebaseDb, isFirebaseConfigured } from '@/lib/firebase';
import { cn } from '@/lib/utils';
import { faceServiceEnabled, useBoardTicketQr } from '@/features/facepass/face-client';

export const Route = createFileRoute('/aplicatie')({
  head: () => ({ meta: [{ title: 'Aplicația participantului — FacePass' }, { name: 'description', content: 'Creează-ți contul FacePass de acasă. Bilet, portofel, istoric și acord facial opțional.' }, { property: 'og:title', content: 'Aplicația participantului — FacePass' }, { property: 'og:description', content: 'Totul începe de acasă. Contul tău, biletul și portofelul de festival.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] }),
  component: ParticipantApp,
});

const pillButton = 'rounded-full font-mono text-[11px] uppercase tracking-[0.12em]';

const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden>
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.4-1.7 4.1-5.5 4.1-3.3 0-6-2.7-6-6.2s2.7-6.2 6-6.2c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.3 14.6 2.3 12 2.3 6.6 2.3 2.3 6.6 2.3 12s4.3 9.7 9.7 9.7c5.6 0 9.3-3.9 9.3-9.5 0-.6-.1-1.1-.2-1.6H12Z" />
    </svg>
  );
}

function ParticipantApp() {
  const { participants, registered, register, update, useDemo, logout, cloudId, cloudStatus } = useFacePass();
  const meId = cloudId ?? 'ana';
  const participant = participants.find(p => p.id === meId);
  // biletul real are codul QR semnat de placă (camera 3D de la poartă îl recunoaște); contul demo „Ana” rămâne demo
  const boardQr = useBoardTicketQr(participant?.name, !!participant && participant.id !== 'ana');
  const isCloud = cloudId !== null;
  const isRegistered = isCloud || registered;

  const [authMode, setAuthMode] = useState<'register' | 'login'>('register');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [terms, setTerms] = useState(false);
  const [tab, setTab] = useState('ticket');
  const [historyTab, setHistoryTab] = useState('transactions');
  const [modal, setModal] = useState<'topup' | 'enroll' | 'withdraw' | 'qr' | null>(null);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState('');
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const liveBalance = useLiveBalance(meId);
  if (!participant) return null;
  const balance = liveBalance ?? participant.balance;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setAuthError('');
    try {
      await action();
    } catch (err) {
      const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
      setAuthError(code.startsWith('auth/') ? authErrorText(err) : firestoreErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const continueWithGoogle = () => run(async () => {
    const auth = getFirebaseAuth();
    const db = getFirebaseDb();
    if (!auth || !db) return;
    const cred = await signInWithPopup(auth, new GoogleAuthProvider());
    await ensureParticipantDoc(db, cred.user); // name + e-mail taken from the Google account
    setNotice('Te-ai conectat cu Google. Biletul tău a fost generat automat.');
  });

  const createAccount = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!terms || !name.trim() || !email.trim()) return;
    const auth = getFirebaseAuth();
    const db = getFirebaseDb();
    if (!auth || !db) {
      register(name.trim(), email.trim(), newTicketCode());
      setNotice('Contul demonstrativ a fost creat. Biletul tău a fost generat automat.');
      return;
    }
    void run(async () => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      const created = await ensureParticipantDoc(db, cred.user, name.trim());
      if (created.name !== name.trim()) await writeParticipantPatch(db, cred.user.uid, { name: name.trim() });
      setPassword('');
      setNotice('Contul tău FacePass a fost creat. Biletul tău a fost generat automat.');
    });
  };

  const signIn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const auth = getFirebaseAuth();
    if (!auth) return;
    void run(async () => {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword('');
      setNotice('Bine ai revenit! Te-ai conectat la contul tău.');
    });
  };

  const signOutAll = async () => {
    const auth = getFirebaseAuth();
    if (auth && isCloud) await signOut(auth).catch(() => undefined);
    logout();
    setTab('ticket');
    setNotice('');
  };
  const openProfile = () => { setTab('profile'); setProfileName(participant.name); setProfileEmail(participant.email); };
  const faceActive = participant.enrolled && participant.consent;
  const braceletLabel = participant.braceletId === undefined ? 'Brățara NFC-83921' : participant.braceletId ? `Brățara ${participant.braceletId}` : 'Brățară';
  const waitingForCloud = cloudStatus.state === 'connecting';

  if (!isRegistered) {
    return (
      <main className="site-width workspace">
        <PageHeading eyebrow="Aplicația participantului" title="Festivalul începe cu tine." subtitle="Pregătește-ți contul de acasă. La festival, rămâne doar să te bucuri." />
        <div className="registration-layout">
          <section className="tool-panel">
            <div className="stepper mb-8">
              <span className="step-dot bg-primary text-ink">1</span><span className="text-foreground">Contul tău</span>
              <span className="h-px w-8 bg-border" />
              <span className="step-dot border border-border text-muted-foreground">2</span><span className="text-muted-foreground">Identificare opțională</span>
            </div>
            <h2 className="display text-[36px]">Biletul tău.<br />Identitatea ta.</h2>
            <p className="mt-4 text-[15px] leading-6 text-muted-foreground">
              {isFirebaseConfigured ? 'Intră cu Google sau creează-ți un cont. Biletul tău se generează automat.' : 'Creează un cont demonstrativ cu date fictive. Biletul tău se generează automat.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2 text-xs">
              <span className={cn('pill', isFirebaseConfigured ? 'pill-ok' : 'pill-muted')}><Database size={12} />{isFirebaseConfigured ? 'Firebase conectat' : 'Firebase neconfigurat · mod demo'}</span>
            </div>
            {cloudStatus.state === 'error' && <Notice error>{cloudStatus.message}</Notice>}

            {isFirebaseConfigured && (
              <>
                <Button type="button" variant="outline" disabled={busy || waitingForCloud} className="mt-6 h-14 w-full rounded-full text-[15px] font-medium" onClick={() => void continueWithGoogle()}>
                  {busy || waitingForCloud ? <Loader2 className="animate-spin" /> : <GoogleMark />}Continuă cu Google
                </Button>
                <div className="my-6 flex items-center gap-3"><span className="h-px flex-1 bg-border" /><span className="subtle-label">sau cu e-mail</span><span className="h-px flex-1 bg-border" /></div>
                <div className="segmented" role="group" aria-label="Tip autentificare">
                  <button type="button" aria-pressed={authMode === 'register'} onClick={() => { setAuthMode('register'); setAuthError(''); }}>Cont nou</button>
                  <button type="button" aria-pressed={authMode === 'login'} onClick={() => { setAuthMode('login'); setAuthError(''); }}>Am deja cont</button>
                </div>
              </>
            )}

            {authMode === 'register' || !isFirebaseConfigured ? (
              <form className="mt-7 flex flex-col gap-5" onSubmit={createAccount}>
                <label className="form-label">Nume complet<input required autoComplete="name" className="field" placeholder="Ana Popescu" value={name} onChange={e => setName(e.target.value)} /></label>
                <label className="form-label">Adresă de email<input required type="email" autoComplete="email" className="field" placeholder="ana@exemplu.ro" value={email} onChange={e => setEmail(e.target.value)} /></label>
                {isFirebaseConfigured && <label className="form-label">Parolă<input required type="password" autoComplete="new-password" minLength={6} className="field" placeholder="Minim 6 caractere" value={password} onChange={e => setPassword(e.target.value)} /></label>}
                <label className="flex items-start gap-3 text-sm leading-6 text-muted-foreground"><input type="checkbox" required checked={terms} onChange={e => setTerms(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[var(--primary)]" />{isFirebaseConfigured ? 'Înțeleg că acesta este un prototip: contul se salvează în Firebase, fără date biometrice reale.' : 'Înțeleg că acesta este un cont demonstrativ, disponibil doar în sesiunea curentă, fără date biometrice reale.'}</label>
                {authError && <Notice error>{authError}</Notice>}
                <Button type="submit" disabled={busy || waitingForCloud} className={cn('h-14', pillButton)}>{busy ? <Loader2 className="animate-spin" /> : null}Creează contul meu <ArrowRight className="ml-auto" /></Button>
              </form>
            ) : (
              <form className="mt-7 flex flex-col gap-5" onSubmit={signIn}>
                <label className="form-label">Adresă de email<input required type="email" autoComplete="email" className="field" placeholder="ana@exemplu.ro" value={email} onChange={e => setEmail(e.target.value)} /></label>
                <label className="form-label">Parolă<input required type="password" autoComplete="current-password" className="field" value={password} onChange={e => setPassword(e.target.value)} /></label>
                {authError && <Notice error>{authError}</Notice>}
                <Button type="submit" disabled={busy || waitingForCloud} className={cn('h-14', pillButton)}>{busy ? <Loader2 className="animate-spin" /> : null}Conectează-te <ArrowRight className="ml-auto" /></Button>
              </form>
            )}
            <div className="my-6 flex items-center gap-3"><span className="h-px flex-1 bg-border" /><span className="subtle-label">sau</span><span className="h-px flex-1 bg-border" /></div>
            <Button variant="outline" className={cn('h-12 w-full', pillButton)} onClick={useDemo}><UserRound />Explorează contul Anei (demo)</Button>
          </section>
          <aside className="registration-visual">
            <Ticket name="Ana Popescu" ticket="FP-849213" />
            <h3 className="display mt-10 text-[30px]">Un cont pentru tot festivalul.</h3>
            <div className="mt-6 flex flex-col gap-4 text-[15px] text-muted-foreground">
              {['Biletul tău, generat automat', 'Sold și istoric, fără surprize', 'Față sau QR — tu alegi'].map(text => (
                <span key={text} className="flex items-center gap-3"><span className="privacy-check size-6"><Check size={13} /></span>{text}</span>
              ))}
            </div>
            <p className="mt-auto flex gap-3 border-t border-border pt-6 text-sm leading-6 text-muted-foreground"><ShieldCheck size={18} className="mt-0.5 shrink-0 text-primary" />Identificarea facială este complet opțională. Ai aceleași funcții prin codul QR.</p>
          </aside>
        </div>
      </main>
    );
  }

  return (
    <main className="site-width workspace">
      <PageHeading eyebrow="Aplicația ta · Day & Night 2026" title={`Bună, ${participant.name.split(' ')[0]}.`} subtitle="Biletul, portofelul și alegerile tale. Toate la îndemână. Ne vedem la festival." />

      <div className="tab-bar mt-0" role="tablist" aria-label="Aplicația participantului">
        {[{ id: 'ticket', label: 'Biletul meu', Icon: TicketIcon }, { id: 'wallet', label: 'Portofel', Icon: Wallet }, { id: 'profile', label: 'Profil și acord', Icon: ShieldCheck }].map(t => (
          <Button variant="ghost" role="tab" aria-selected={tab === t.id} key={t.id} onClick={() => { setNotice(''); if (t.id === 'profile') openProfile(); else setTab(t.id); }}><t.Icon />{t.label}</Button>
        ))}
      </div>
      {cloudStatus.state === 'error' && <div className="mb-6"><Notice error>{cloudStatus.message}</Notice></div>}
      {notice && <div className="mb-6"><Notice>{notice}</Notice></div>}

      {tab === 'ticket' && (
        <div className="workspace-grid mt-8">
          <section>
            <Ticket name={participant.name} ticket={participant.ticket} qr={boardQr} />
            <Button variant="outline" className={cn('mt-4 h-12 w-full', pillButton)} onClick={() => setModal('qr')}><QrCode />Afișează codul QR <ArrowUpRight className="ml-auto" /></Button>
            <div className="mt-4 divide-y divide-border rounded-3xl border border-border px-5">
              <div className="flex justify-between gap-4 py-4 text-sm"><span className="text-muted-foreground">Starea accesului</span><span className="flex items-center gap-1.5 text-success"><CircleCheck size={14} />{participant.inside ? 'În interiorul festivalului' : 'Pregătit de festival'}</span></div>
              <div className="flex justify-between gap-4 py-4 text-sm">
                <span className="text-muted-foreground">{braceletLabel}</span>
                {participant.braceletId === null
                  ? <span className="pill pill-muted">Se primește la prima intrare</span>
                  : <span className={cn('pill', participant.braceletBlocked ? 'pill-bad' : 'pill-ok')}>{participant.braceletBlocked ? 'Blocată' : 'Activă'}</span>}
              </div>
              {isCloud && <div className="flex justify-between gap-4 py-4 text-sm"><span className="text-muted-foreground">Date salvate</span><span className="flex items-center gap-1.5"><Database size={14} className="text-primary" />Firebase · sincronizat</span></div>}
            </div>
          </section>
          <section>
            <Balance balance={balance}><Button variant="outline" className={cn('h-11', pillButton)} onClick={() => setModal('topup')}><Plus />Alimentează</Button></Balance>
            <div className="tool-panel mt-4">
              <div className="flex items-center gap-4">
                <span className={cn('icon-chip size-12 rounded-2xl', faceActive && 'border-primary text-primary')}><ScanFace size={22} /></span>
                <div className="flex-1"><h2 className="font-semibold">Identificare facială</h2><span className="text-sm text-muted-foreground">{faceActive ? 'Activă în simulare · acord oferit' : 'Opțională · încă neactivată'}</span></div>
                <span className={cn('pill', faceActive ? 'pill-ok' : 'pill-muted')}>{faceActive ? 'Activă' : 'Opțional'}</span>
              </div>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">{participant.enrolled ? 'Poți folosi fața simulată la intrare, la plată și la chioșc. Codul QR rămâne disponibil.' : 'Poți alege fața pentru o experiență mai simplă. Dacă preferi, continuă doar cu codul QR.'}</p>
              <Button variant="outline" className={cn('mt-5 h-11', pillButton)} onClick={() => { if (participant.enrolled) openProfile(); else { setConsent(false); setModal('enroll'); } }}>{participant.enrolled ? 'Gestionează acordul' : 'Activează identificarea simulată'}<ArrowRight /></Button>
            </div>
            <h2 className="mb-2 mt-8 text-sm font-semibold">Ultimele tranzacții</h2>
            <TransactionHistory participantId={meId} />
          </section>
        </div>
      )}

      {tab === 'wallet' && (
        <div className="mt-8">
          <Balance balance={balance} />
          <div className="mt-6"><TopUpPanel participantId={meId} onDone={setNotice} /></div>
          <div className="tab-bar" role="tablist" aria-label="Istoric portofel">
            <Button role="tab" variant="ghost" aria-selected={historyTab === 'transactions'} onClick={() => setHistoryTab('transactions')}>Tranzacții</Button>
            <Button role="tab" variant="ghost" aria-selected={historyTab === 'entries'} onClick={() => setHistoryTab('entries')}>Intrări și ieșiri</Button>
          </div>
          {historyTab === 'transactions' ? <TransactionHistory participantId={meId} /> : <EntryHistory participantId={meId} />}
          <p className="mt-6 text-sm text-muted-foreground">Plățile și alimentările sunt demonstrative. Nu se folosesc bani reali sau date de card.</p>
        </div>
      )}

      {tab === 'profile' && (
        <div className="workspace-grid mt-8">
          <section className="tool-panel">
            <div className="tool-header"><h2 className="flex items-center gap-2 text-sm font-semibold"><UserRound size={18} />Datele contului</h2></div>
            <form
              className="flex flex-col gap-5"
              onSubmit={e => {
                e.preventDefault();
                update(meId, isCloud ? { name: profileName.trim() } : { name: profileName.trim(), email: profileEmail.trim() });
                const user = getFirebaseAuth()?.currentUser;
                if (isCloud && user) void updateProfile(user, { displayName: profileName.trim() }).catch(() => undefined);
                setNotice(isCloud ? 'Datele contului au fost salvate în Firebase.' : 'Datele contului demonstrativ au fost actualizate.');
              }}
            >
              <label className="form-label">Nume complet<input required className="field" value={profileName} onChange={e => setProfileName(e.target.value)} /></label>
              <label className="form-label">Email<input required type="email" readOnly={isCloud} className={cn('field', isCloud && 'text-muted-foreground')} value={profileEmail} onChange={e => setProfileEmail(e.target.value)} /></label>
              <label className="form-label">Cod bilet<input readOnly className="field font-mono text-muted-foreground" value={participant.ticket} /></label>
              <Button type="submit" className={cn('h-12', pillButton)}>Salvează modificările <Check /></Button>
            </form>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
              <span className="text-sm text-muted-foreground">{cloudStatus.state === 'ready' ? <>Cont Firebase · <span className="text-foreground">{cloudStatus.email}</span></> : 'Cont demonstrativ (fără Firebase)'}</span>
              <Button variant="outline" className={cn('h-11', pillButton)} onClick={() => void signOutAll()}><LogOut />Deconectare</Button>
            </div>
          </section>
          <section className="tool-panel flex flex-col">
            <div className="tool-header"><h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={18} />Acordul facial</h2><span className={cn('pill', participant.consent ? 'pill-ok' : 'pill-muted')}>{participant.consent ? 'Activ' : 'Opțional'}</span></div>
            <h3 className="display text-[32px]">Tu decizi cum te identifici.</h3>
            <p className="mt-4 text-sm leading-7 text-muted-foreground">Fața poate fi folosită doar pentru acces, plăți confirmate și contul tău. Îți poți retrage acordul oricând și continua cu codul QR, fără să pierzi vreo funcție.</p>
            {isCloud && (participant.consentVersion || participant.consentGivenAt || participant.consentWithdrawnAt) && (
              <dl className="mt-5 divide-y divide-border rounded-2xl border border-border px-4 text-sm">
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-foreground">Versiunea textului de acord</dt><dd className="font-mono">{participant.consentVersion ?? '—'}</dd></div>
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-foreground">Acord dat</dt><dd className="num font-mono">{formatDateTime(participant.consentGivenAt)}</dd></div>
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-foreground">Acord retras</dt><dd className="num font-mono">{formatDateTime(participant.consentWithdrawnAt)}</dd></div>
              </dl>
            )}
            <div className="mt-5 flex gap-3 rounded-2xl border border-border bg-secondary p-4"><LockKeyhole size={19} className="shrink-0 text-primary" /><p className="text-sm leading-6 text-muted-foreground">În această demonstrație nu sunt capturate fotografii și nu este creat sau stocat niciun șablon biometric real.</p></div>
            <Button variant="outline" className={cn('mt-auto h-12 w-full', pillButton, 'mt-6')} onClick={() => { if (participant.consent) setModal('withdraw'); else { setConsent(false); setModal('enroll'); } }}><ScanFace />{participant.consent ? 'Retrage acordul facial' : 'Activează identificarea simulată'}</Button>
          </section>
        </div>
      )}

      <Dialog open={modal !== null} onOpenChange={open => { if (!open) setModal(null); }}>
        <DialogContent className="w-[calc(100%-40px)] max-w-[480px] rounded-3xl border-border bg-card p-7">
          {modal === 'topup' && (
            <>
              <Wallet size={27} className="text-primary" />
              <DialogTitle className="font-display text-2xl font-black uppercase tracking-tight">Depozitare fonduri</DialogTitle>
              <DialogDescription className="leading-relaxed">Alege suma și plătește cu cardul (simulare). Banii apar imediat în sold, pe toate ecranele.</DialogDescription>
              <TopUpPanel compact participantId={meId} onDone={message => { setModal(null); setNotice(message); }} />
            </>
          )}
          {modal === 'enroll' && (
            <>
              <ScanFace size={27} className="text-primary" />
              <DialogTitle className="font-display text-2xl font-black uppercase tracking-tight">Identitatea ta. Alegerea ta.</DialogTitle>
              <DialogDescription className="leading-relaxed">Acord pentru folosirea feței la intrare, plăți confirmate și accesul la cont. Codul QR rămâne o alternativă completă.</DialogDescription>
              <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--primary)]" checked={consent} onChange={e => setConsent(e.target.checked)} />Sunt de acord să folosesc fața mea pentru intrare și plăți în această simulare.</label>
              {faceServiceEnabled ? (
                <>
                  <p className="rounded-2xl bg-secondary p-4 text-sm leading-6 text-muted-foreground">Fața se înregistrează la <span className="text-foreground">prima intrare</span>: apropii cardul de cititorul porții și privești camera. Vectorul feței rămâne criptat pe dispozitivul porții; nu se salvează fotografii.</p>
                  <Button className={cn('mt-4 h-12 w-full', pillButton)} disabled={!consent} onClick={() => { if (!consent) return; update(meId, { consent: true, enrolled: false }); setModal(null); setNotice('Acord activat. La prima intrare apropie cardul de poartă și privește camera: fața se înregistrează atunci.'); }}><ScanFace />Activează acordul</Button>
                </>
              ) : (
                <Scanner method="face" disabled={!consent} label="Simulează selfie-ul live" onComplete={() => { if (!consent) return; update(meId, { consent: true, enrolled: true }); setModal(null); setNotice('Identificarea facială simulată este activă. Nu s-au capturat fotografii sau date biometrice.'); }} />
              )}
            </>
          )}
          {modal === 'withdraw' && (
            <>
              <ShieldCheck size={27} className="text-primary" />
              <DialogTitle className="font-display text-2xl font-black uppercase tracking-tight">Retragi acordul facial?</DialogTitle>
              <DialogDescription className="leading-relaxed">Identificarea facială simulată va fi dezactivată. Nu există date biometrice reale de șters. Soldul, biletul și codul QR rămân disponibile.</DialogDescription>
              <Button className={cn('mt-4 h-12', pillButton)} onClick={() => { update(meId, { consent: false, enrolled: false }); setModal(null); setNotice('Acord retras. Identificarea facială este dezactivată; codul QR rămâne activ.'); }}>Confirmă retragerea</Button>
              <Button variant="outline" className={cn('h-12', pillButton)} onClick={() => setModal(null)}>Păstrează acordul</Button>
            </>
          )}
          {modal === 'qr' && (
            <>
              <DialogTitle className="font-display text-2xl font-black uppercase tracking-tight">Codul tău de festival</DialogTitle>
              <DialogDescription>{participant.name} · {participant.ticket} · {boardQr ? 'arată-l camerei 3D de la poartă, chioșc sau bar (30–50 cm)' : 'bilet demonstrativ'}</DialogDescription>
              <div className="qr-paper mx-auto my-5 p-4"><QRCodeSVG value={boardQr ?? `facepass-demo:${participant.ticket}`} size={260} level="L" marginSize={2} bgColor="var(--qr-background)" fgColor="var(--qr-foreground)" /></div>
              <p className="subtle-label text-center">Day &amp; Night · General Access · 17–19 iulie 2026</p>
              <Button variant="outline" className={cn('h-12', pillButton)} onClick={() => setModal(null)}>Închide</Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
