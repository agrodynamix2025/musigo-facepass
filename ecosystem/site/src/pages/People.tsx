import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ClipboardCopy, Search } from 'lucide-react';
import { clock, money, type Person } from '@shared/api';
import { board, usePoll } from '../board';
import { Empty, Initials, Offline, Panel, Pill, Stat, Title } from '../ui';

const FILTERS = [
  { id: 'came', label: 'Au venit', test: (p: Person) => p.entries > 0 || p.inside },
  { id: 'inside', label: 'Înăuntru acum', test: (p: Person) => p.inside },
  { id: 'app', label: 'Bilet din aplicație', test: (p: Person) => p.app },
  { id: 'all', label: 'Toți', test: () => true },
] as const;

export default function People() {
  const ppl = usePoll(() => board.people(), 2500);
  const [f, setF] = useState<(typeof FILTERS)[number]['id']>('came');
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState('');
  const all = ppl.data ?? [];
  const list = useMemo(() => {
    const test = FILTERS.find(x => x.id === f)!.test;
    const needle = q.trim().toLocaleLowerCase('ro');
    return all.filter(test).filter(p => !needle || p.name.toLocaleLowerCase('ro').includes(needle))
      .sort((a, b) => (b.last_in ?? 0) - (a.last_in ?? 0) || a.name.localeCompare(b.name, 'ro'));
  }, [all, f, q]);
  const came = all.filter(p => p.entries > 0 || p.inside);

  // „Menționează cine a venit”: text gata de lipit în mesaje / raport
  const report = async () => {
    const lines = came.sort((a, b) => (a.first_in ?? 0) - (b.first_in ?? 0))
      .map(p => `• ${p.name} — a intrat la ${clock(p.first_in)}${p.entries > 1 ? ` (${p.entries} intrări)` : ''}${p.inside ? ', e înăuntru' : ', a ieșit'}`);
    const text = `Au venit la DAY & NIGHT Festival (${came.length}):\n${lines.join('\n')}`;
    try { await navigator.clipboard.writeText(text); setCopied('Lista a fost copiată.'); }
    catch { setCopied(text); }
  };

  return (
    <>
      <Title kicker="Participanți" sub="Toți cei înregistrați pe placă: din aplicație, cu brățară sau cu cod QR. Cine a trecut de poartă apare aici automat."
        right={<button className="btn" onClick={() => void report()} disabled={!came.length}><ClipboardCopy size={16} />Copiază cine a venit</button>}>Oameni</Title>
      {ppl.offline && !ppl.data ? <Offline /> : (
        <>
          <div className="stats">
            <Stat label="Au venit" value={came.length} />
            <Stat label="Înăuntru acum" value={all.filter(p => p.inside).length} tone="cool" />
            <Stat label="Cu fața salvată" value={all.filter(p => p.has_face).length} />
            <Stat label="Carduri blocate" value={all.filter(p => p.blocked && p.card).length} hint={(() => { const n = all.filter(p => p.blocked && !p.card).length; return n ? `+ ${n} ${n === 1 ? 'cont blocat' : 'conturi blocate'} fără card` : 'carduri NFC reale'; })()} tone="warm" />
          </div>
          {copied && <p className="note strong" role="status" style={{ whiteSpace: 'pre-wrap' }}>{copied}</p>}
          <Panel>
            <div className="toolbar">
              <div className="seg" role="tablist">
                {FILTERS.map(x => (
                  <button key={x.id} role="tab" aria-selected={f === x.id} className={f === x.id ? 'on' : ''} onClick={() => setF(x.id)}>
                    {f === x.id && <motion.span layoutId="seg" className="seg-pill" />}<span>{x.label}</span>
                  </button>
                ))}
              </div>
              <label className="search"><Search size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Caută un nume" /></label>
            </div>
            {list.length === 0 ? <Empty>Nimeni aici încă.</Empty> : (
              <div className="table" role="table">
                <div className="tr th" role="row"><span>Nume</span><span>Stare</span><span>Prima intrare</span><span>Intrări</span><span>Bilet</span><span>Unde</span><span>Sold</span></div>
                <AnimatePresence initial={false}>
                  {list.map(p => (
                    <motion.div key={p.pid} className="tr" role="row" layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                      <span className="who"><Initials name={p.name} tone={p.inside ? 'ok' : ''} /><b>{p.name}</b>{p.blocked && <Pill tone="bad">{p.card ? 'card blocat' : 'cont blocat'}</Pill>}</span>
                      <span>{p.inside ? <Pill tone="ok">înăuntru</Pill> : p.entries ? <Pill>a ieșit</Pill> : <Pill>n-a venit</Pill>}</span>
                      <span>{clock(p.first_in)}</span>
                      <span>{p.entries || '—'}</span>
                      <span>{p.ticket ?? '—'}{p.method ? ` · ${p.method === 'qr' ? 'QR' : 'NFC'}` : ''}</span>
                      <span>{p.zone_name ?? '—'}{p.zone_estimated ? ' (estimat)' : ''}</span>
                      <span>{money(p.balance)}</span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </Panel>
        </>
      )}
    </>
  );
}
