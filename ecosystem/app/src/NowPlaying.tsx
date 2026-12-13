/**
 * Mini-player „Acum pe scenă”, în stilul Apple Music: copertă animată, artist, egalizator, progres.
 * Line-up-ul e fictiv (artiști inventați pentru demo). Doar vizual — nu redă sunet.
 */
import { useEffect, useState } from 'react';
import { Pause, Play, SkipForward } from 'lucide-react';

export const LINEUP = [
  { artist: 'Nova Lumen', track: 'Neon Tide', stage: 'Main Stage', colors: ['#ff2d55', '#ff9f0a', '#ffd60a'] },
  { artist: 'Bass Theory', track: 'Low End Club', stage: 'Arena', colors: ['#5e5ce6', '#bf5af2', '#ff2d55'] },
  { artist: 'Aurora Drift', track: 'Polar Lights', stage: 'Main Stage', colors: ['#30d158', '#64d2ff', '#5e5ce6'] },
  { artist: 'Midnight Choir', track: 'Echoes', stage: 'Silent Disco', colors: ['#bf5af2', '#ff375f', '#ff9f0a'] },
  { artist: 'Kinetic Bloom', track: 'Sunrise Run', stage: 'Arena', colors: ['#ffd60a', '#ff9f0a', '#30d158'] },
  { artist: 'Velvet Static', track: 'Afterglow', stage: 'Main Stage', colors: ['#64d2ff', '#0a84ff', '#bf5af2'] },
];
const LEN = 42; // „secunde” per piesă, ca demo

export function NowPlaying({ className = '' }: { className?: string }) {
  const [i, setI] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT(x => {
      if (x + 1 >= LEN) { setI(k => (k + 1) % LINEUP.length); return 0; }
      return x + 1;
    }), 1000);
    return () => clearInterval(id);
  }, [playing]);
  const song = LINEUP[i] ?? LINEUP[0]!;
  const [a, b, c] = song.colors;
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return (
    <div className={`np ${playing ? 'np-on' : ''} ${className}`} style={{ ['--a' as string]: a, ['--b' as string]: b, ['--c' as string]: c }} role="region" aria-label="Acum pe scenă">
      <div className="np-art" aria-hidden><span className="np-disc" /></div>
      <div className="np-meta">
        <span className="np-live">● LIVE · {song.stage}</span>
        <b>{song.track}</b>
        <span className="np-artist">{song.artist}</span>
        <div className="np-bar"><i style={{ width: `${(t / LEN) * 100}%` }} /></div>
        <div className="np-time"><span>{mmss(t)}</span><span>-{mmss(LEN - t)}</span></div>
      </div>
      <span className="np-eq" aria-hidden>{Array.from({ length: 5 }, (_, k) => <i key={k} style={{ animationDelay: `${-k * 170}ms` }} />)}</span>
      <div className="np-ctl">
        <button type="button" aria-label={playing ? 'Pauză' : 'Redă'} onClick={() => setPlaying(p => !p)}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <button type="button" aria-label="Următorul artist" onClick={() => { setI(k => (k + 1) % LINEUP.length); setT(0); }}><SkipForward size={18} /></button>
      </div>
    </div>
  );
}

/** Banda line-up-ului, care rulează (artiști inventați). */
export function LineupMarquee() {
  const row = [...LINEUP, ...LINEUP];
  return (
    <div className="lu" aria-hidden>
      <div className="lu-row">
        {row.map((s, k) => (
          <span key={k} style={{ ['--a' as string]: s.colors[0], ['--b' as string]: s.colors[2] }}>
            <em>{s.artist}</em><small>{s.stage}</small>
          </span>
        ))}
      </div>
    </div>
  );
}
