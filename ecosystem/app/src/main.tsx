import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import type { Me } from '@shared/api';
import { app, server, session } from './api';
import { BuyFlow, QrSetup, Welcome } from './Buy';
import { Tabs } from './Tabs';
import { MorphField } from './MorphField';
import './app.css';

function Settings({ onBack }: { onBack: () => void }) {
  const [url, setUrl] = useState(server.get());
  const [msg, setMsg] = useState('');
  const test = async () => {
    server.set(url);
    try { await app.catalog(); setMsg('Conectat la placa FacePass.'); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="flow"><section className="flow-body">
      <h2>Conexiune</h2>
      <p className="fine">Telefonul trebuie să fie în același Wi-Fi cu placa FacePass.</p>
      <label className="field"><span>Adresa plăcii</span><input value={url} onChange={e => setUrl(e.target.value)} /></label>
      <button className="cta" onClick={() => void test()}>Testează și salvează</button>
      {msg && <p className="fine">{msg}</p>}
      <button className="linkish" onClick={onBack}>Înapoi</button>
    </section></div>
  );
}

function Root() {
  const [me, setMe] = useState<Me | null>(null);
  const [view, setView] = useState<'loading' | 'welcome' | 'buy' | 'settings' | 'home'>('loading');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!session.token()) { setView('welcome'); return; }
    app.me().then(m => { setMe(m); setView('home'); })
      .catch(e => { setErr((e as Error).message); setView(/negăsit|anulat/i.test((e as Error).message) ? 'welcome' : 'home'); });
  }, []);

  if (view === 'loading') return <div className="center-msg">FacePass…</div>;
  if (view === 'settings') return <Settings onBack={() => setView(me ? 'home' : 'welcome')} />;
  if (view === 'buy') return <BuyFlow onCancel={() => setView('welcome')} onDone={m => { setMe(m); setView('home'); }} />;
  if (view === 'welcome' || !me) {
    return (
      <>
        {err && view === 'home' && <p className="err banner">{err} <button className="linkish" onClick={() => setView('settings')}>Setări</button></p>}
        <Welcome onBuy={() => setView('buy')} onSettings={() => setView('settings')} />
      </>
    );
  }
  if (me.method === 'qr' && !me.ready) return <QrSetup me={me} onDone={setMe} />;   // obligatoriu înainte de cod
  return <Tabs me={me} setMe={setMe} onLogout={() => { setMe(null); setView('welcome'); }} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><MotionConfig reducedMotion="user"><div className="bg" aria-hidden><i /><i /><i /><MorphField className="morph-bg" count={5000} opacity={0.55} zoom={0.85} /></div><Root /></MotionConfig></StrictMode>,
);
