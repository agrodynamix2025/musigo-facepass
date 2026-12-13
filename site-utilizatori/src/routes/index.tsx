import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { MotionConfig, motion, useMotionTemplate, useScroll, useTransform } from 'motion/react';
import { ArrowUpRight, Check, ScanFace } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { interfaces } from '@/components/facepass/shared';
import { BlurFade } from '@/components/magicui/blur-fade';
import { ScrollVelocityContainer, ScrollVelocityRow } from '@/components/magicui/scroll-based-velocity';
import { AnimatedAnchor, AnimatedLink, CardUnderline } from '@/components/skiper/animated-link';
import { ParticleStage } from '@/components/facepass/landing/particle-stage';
import { ChapterRail, Magnetic, ScrollProgress, TiltCard, WordReveal } from '@/components/facepass/landing/fx';
import { useSmoothScroll } from '@/components/facepass/landing/use-smooth-scroll';

export const Route = createFileRoute('/')({
  head: () => ({ meta: [
    { title: 'FacePass — Mai mult festival. Mai puține griji.' },
    { name: 'description', content: 'Identitatea ta digitală de festival. Intrare, plăți și contul tău, într-un singur loc.' },
    { property: 'og:title', content: 'FacePass — Mai mult festival. Mai puține griji.' },
    { property: 'og:description', content: 'Un singur cont. Față sau QR. Experiența de festival, fără griji.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: Index,
});

const vars = (v: Record<string, string | number>) => v as CSSProperties;
const pad = (n: number) => String(n).padStart(2, '0');

function Index() {
  const [active, setActive] = useState(0);
  useSmoothScroll();
  return (
    <MotionConfig reducedMotion="user">
      <ScrollProgress />
      <ParticleStage onChapter={setActive} />
      <ChapterRail active={active} />
      <main className="lp-main">
        <Hero />
        <Marquee />
        <section className="lp-manifesto-wrap" aria-label="Pe scurt">
          <div className="site-width">
            <WordReveal className="lp-manifesto" text="Un singur cont pentru tot festivalul. Intri, plătești și îți vezi contul fără cozi. Tu alegi cum te identifici: *fața* sau *codul QR*." />
          </div>
        </section>
        {STORY.map((chapter, i) => <Chapter key={chapter.id} index={i + 1} {...chapter} />)}
        <Finale />
      </main>
    </MotionConfig>
  );
}

/* ------------------------------------------------------------------ hero */
function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], [0, -160]);
  const opacity = useTransform(scrollYProgress, [0, 0.7], [1, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.9]);
  const blur = useTransform(scrollYProgress, [0, 0.7], [0, 12]);
  const filter = useMotionTemplate`blur(${blur}px)`;

  return (
    <section ref={ref} id="start" data-chapter={0} className="lp-hero">
      {/* Same markup on server and client; reduced motion is handled in CSS (no hydration mismatch). */}
      <motion.div className="site-width lp-hero-inner" style={{ y, opacity, scale, filter }}>
        <p className="eyebrow lp-rise flex items-center justify-center gap-2.5" style={vars({ '--d': '80ms' })}>
          <span className="status-dot" /> Identitatea ta de festival
        </p>
        <h1 className="lp-title">
          <span className="sr-only">FacePass</span>
          <span aria-hidden className="lp-title-letters">
            {'Facepass'.split('').map((ch, i) => <span key={i} className="lp-letter" style={vars({ '--i': i })}>{ch}</span>)}
            <span className="lp-letter text-primary" style={vars({ '--i': 8 })}>.</span>
          </span>
        </h1>
        <p className="lp-tagline lp-rise" style={vars({ '--d': '720ms' })}>
          Mai mult festival. <span className="text-muted-foreground">Mai puține griji.</span>
        </p>
        <div className="lp-rise mt-10 flex flex-wrap items-center justify-center gap-x-9 gap-y-5" style={vars({ '--d': '880ms' })}>
          <Magnetic>
            <Button asChild size="lg" className="h-14 rounded-full px-8 text-[15px] font-medium">
              <Link to="/incepe">Începe <ArrowUpRight /></Link>
            </Button>
          </Magnetic>
          <AnimatedAnchor href="#fata" arrow="down" className="text-[15px] text-muted-foreground transition-colors hover:text-foreground">
            Cum funcționează
          </AnimatedAnchor>
        </div>
      </motion.div>
      <div className="lp-scroll-hint" aria-hidden><span>Derulează</span><i /></div>
    </section>
  );
}

/* ------------------------------------------------------------------ marquee */
function Marquee() {
  return (
    <section className="lp-marquee" aria-hidden>
      <ScrollVelocityContainer>
        <ScrollVelocityRow baseVelocity={2.6} direction={1}>
          {['Față', 'QR', 'Un singur sold', 'Fără cozi', 'Controlul e al tău'].map(w => (
            <span key={w} className="lp-marquee-word">{w}<span className="lp-marquee-dot" /></span>
          ))}
        </ScrollVelocityRow>
        <ScrollVelocityRow baseVelocity={2.6} direction={-1}>
          {['Aplicația ta', 'Intrare', 'Terminal de plată', 'Chioșc'].map(w => (
            <span key={w} className="lp-marquee-word lp-outline">{w}<span className="lp-marquee-dot" /></span>
          ))}
        </ScrollVelocityRow>
      </ScrollVelocityContainer>
    </section>
  );
}

/* ------------------------------------------------------------------ story chapters */
interface StoryChapter {
  id: string;
  kicker: string;
  title: string;
  body: string;
  facts: readonly string[];
  /** Where the text sits; the 3D formation takes the other side. */
  side: 'left' | 'right';
  card: ReactNode;
}

function Chapter({ index, id, kicker, title, body, facts, side, card }: StoryChapter & { index: number }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const numberY = useTransform(scrollYProgress, [0, 1], [140, -140]);
  const cardY = useTransform(scrollYProgress, [0, 1], [180, -180]);
  const tilt = side === 'left' ? 5 : -5;
  const cardRotate = useTransform(scrollYProgress, [0, 1], [tilt, -tilt]);

  return (
    <section ref={ref} id={id} data-chapter={index} data-side={side} className="lp-chapter" aria-labelledby={`${id}-title`}>
      <div className="site-width lp-chapter-grid">
        <div className="lp-copy" data-copy>
          <motion.span className="lp-num" aria-hidden style={{ y: numberY }}>{pad(index)}</motion.span>
          <BlurFade>
            <p className="eyebrow flex items-center gap-3"><span className="lp-kicker-line" />{pad(index)} · {kicker}</p>
          </BlurFade>
          <BlurFade delay={0.08}>
            <h2 id={`${id}-title`} className="lp-h2">{title}</h2>
          </BlurFade>
          <BlurFade delay={0.16}>
            <p className="lp-body">{body}</p>
          </BlurFade>
          <BlurFade delay={0.24}>
            <ul className="lp-facts">
              {facts.map(f => <li key={f}><Check size={14} strokeWidth={2.4} aria-hidden />{f}</li>)}
            </ul>
          </BlurFade>
        </div>
        <motion.div className="lp-float" aria-hidden style={{ y: cardY, rotate: cardRotate }}>
          <BlurFade delay={0.3} direction={side === 'left' ? 'left' : 'right'} offset={28}>{card}</BlurFade>
        </motion.div>
      </div>
    </section>
  );
}

/* Illustrative fragments of the real screens, floating next to the 3D formation (decorative). */
function GateCard() {
  return (
    <div className="lp-glass">
      <div className="flex items-center justify-between gap-4">
        <span className="subtle-label">Poarta Nord · Față</span>
        <span className="pill pill-ok">Permis</span>
      </div>
      <div className="mt-5 flex items-center gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-success text-ink"><Check size={20} strokeWidth={2.6} /></span>
        <div>
          <p className="text-[17px] font-semibold">Bine ai venit, Ana!</p>
          <p className="text-sm text-muted-foreground">Bilet valid · prima intrare</p>
        </div>
      </div>
      <div className="mt-5 h-1 overflow-hidden rounded-full bg-secondary"><div className="lp-meter h-full rounded-full bg-primary" /></div>
    </div>
  );
}

function TicketCard() {
  return (
    <div className="lp-glass lp-glass-paper">
      <div className="flex items-start justify-between gap-6">
        <div>
          <span className="subtle-label !text-ink/60">Bilet digital</span>
          <p className="mt-2 font-display text-[26px] font-black uppercase leading-none tracking-tight">FP-849213</p>
          <p className="mt-2 text-sm text-ink/70">Acces general</p>
        </div>
        <div className="rounded-xl bg-white p-1.5"><QRCodeSVG value="FP-849213" size={76} bgColor="#ffffff" fgColor="#0a0a0a" /></div>
      </div>
      <div className="mt-5 flex items-center gap-2 border-t border-dashed border-ink/25 pt-4 text-sm font-medium">
        <span className="size-2 rounded-full bg-success" /> Valid · verificat automat
      </div>
    </div>
  );
}

function ReceiptCard() {
  return (
    <div className="lp-glass">
      <div className="flex items-center justify-between">
        <span className="subtle-label">Bar Central</span>
        <span className="subtle-label">Comanda #214</span>
      </div>
      <div className="mt-4 space-y-2.5 text-sm">
        <div className="flex justify-between"><span>Bere artizanală</span><span className="num">15 lei</span></div>
        <div className="flex justify-between text-muted-foreground"><span>Apă plată</span><span className="num">8 lei</span></div>
      </div>
      <div className="mt-4 flex items-end justify-between border-t border-border pt-4">
        <span className="subtle-label">Total</span>
        <span className="font-display text-[28px] font-black leading-none">23 lei</span>
      </div>
      <div className="mt-4 grid h-11 place-items-center rounded-full bg-primary text-[14px] font-semibold text-ink">Accept</div>
      <p className="mt-3 text-center text-xs text-muted-foreground">Sold după plată: <span className="num text-foreground">237 lei</span></p>
    </div>
  );
}

function ControlCard() {
  return (
    <div className="lp-glass">
      <div className="flex items-center justify-between gap-6">
        <span className="flex items-center gap-2.5 text-sm"><ScanFace size={17} /> Folosesc fața la intrare</span>
        <span className="lp-switch" />
      </div>
      <div className="mt-4 flex items-center justify-between gap-6 border-t border-border pt-4 text-sm">
        <span className="text-muted-foreground">Șablonul feței</span>
        <span className="pill pill-muted">Șters</span>
      </div>
      <div className="mt-4 flex items-center justify-between gap-6 border-t border-border pt-4 text-sm">
        <span className="text-muted-foreground">Brățara ta</span>
        <span className="pill pill-bad">Blocată</span>
      </div>
    </div>
  );
}

const STORY: readonly StoryChapter[] = [
  {
    id: 'fata', kicker: 'Identificare', side: 'left', card: <GateCard />,
    title: 'Fața ta e biletul.',
    body: 'Te uiți în cameră la poartă și intri într-o secundă. Nu vrei? Arăți codul QR. Fața e mereu opțională.',
    facts: ['Față sau QR', 'Verificare într-o secundă', 'Nicio fotografie stocată'],
  },
  {
    id: 'bilet', kicker: 'Bilet', side: 'right', card: <TicketCard />,
    title: 'Un cod. Toate porțile.',
    body: 'Biletul stă în aplicație, cu cod QR. Îl scanezi la intrare sau la chioșc și se verifică automat. Nu poți intra de două ori fără să ieși.',
    facts: ['Bilet digital', 'Verificare automată', 'Fără intrări duble'],
  },
  {
    id: 'plati', kicker: 'Plăți', side: 'left', card: <ReceiptCard />,
    title: 'Un singur sold.',
    body: 'Alimentezi contul din aplicație și plătești la bar cu fața sau cu QR-ul. Nimic nu se scade până nu apeși Accept, iar soldul se actualizează pe loc.',
    facts: ['Plătești doar cu Accept', 'Sold în timp real', 'Istoric complet'],
  },
  {
    id: 'control', kicker: 'Control', side: 'right', card: <ControlCard />,
    title: 'Controlul e al tău.',
    body: 'Retragi acordul pentru față oricând, iar șablonul se șterge pe loc. Ți-ai pierdut brățara? O blochezi din chioșc în câteva secunde.',
    facts: ['Acord retras, șablon șters', 'Brățară blocată pe loc', 'Vezi tot ce se întâmplă'],
  },
];

/* ------------------------------------------------------------------ finale */
function Finale() {
  return (
    <section id="final" className="lp-final" aria-labelledby="final-title">
      {/* The heading block (not the whole section) is the chapter anchor for the 3D mark. */}
      <div data-chapter={5} className="site-width lp-final-head">
        <div className="mx-auto max-w-3xl text-center" data-copy>
          <BlurFade><p className="eyebrow">05 · Începe</p></BlurFade>
          <BlurFade delay={0.08}>
            <h2 id="final-title" className="lp-h2 mt-5">Gata de festival<span className="text-primary">?</span></h2>
          </BlurFade>
          <BlurFade delay={0.16}>
            <p className="lp-body mx-auto">Alege un ecran și încearcă-l. Totul rulează în modul demo, fără plăți reale și fără date biometrice reale.</p>
          </BlurFade>
          <BlurFade delay={0.24}>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-x-9 gap-y-5">
              <Magnetic>
                <Button asChild size="lg" className="h-14 rounded-full px-8 text-[15px] font-medium">
                  <Link to="/incepe">Începe <ArrowUpRight /></Link>
                </Button>
              </Magnetic>
              <AnimatedLink to="/aplicatie" className="text-[15px] text-muted-foreground transition-colors hover:text-foreground">Creează-ți contul</AnimatedLink>
            </div>
          </BlurFade>
        </div>
      </div>

      <div className="site-width">
        <ol className="lp-journey" aria-label="Cele patru ecrane FacePass">
          {interfaces.map((it, i) => (
            <li key={it.to}>
              <BlurFade delay={0.08 * i} className="h-full">
                <TiltCard className="h-full">
                  <Link to={it.to} className="lp-journey-card group">
                    <span className="flex items-center justify-between">
                      <span className="lp-journey-num">{it.number}</span>
                      <it.icon size={20} strokeWidth={1.6} aria-hidden />
                    </span>
                    <span className="lp-journey-name"><CardUnderline>{it.name}</CardUnderline></span>
                    <span className="mt-3 block text-sm leading-6 text-muted-foreground">{it.detail}</span>
                    <span className="mt-auto flex items-center justify-between gap-3 pt-8">
                      <span className="subtle-label">{it.where}</span>
                      <ArrowUpRight size={18} className="interface-arrow shrink-0" aria-hidden />
                    </span>
                  </Link>
                </TiltCard>
              </BlurFade>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
