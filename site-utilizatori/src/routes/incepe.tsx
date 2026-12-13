import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowUpRight, Check, MapPin } from 'lucide-react';
import { interfaces } from '@/components/facepass/shared';

export const Route = createFileRoute('/incepe')({
  head: () => ({ meta: [
    { title: 'Începe — FacePass' },
    { name: 'description', content: 'Alege una dintre cele patru experiențe FacePass: aplicația ta, intrarea în festival, plata și chioșcul.' },
    { property: 'og:title', content: 'Începe — FacePass' },
    { property: 'og:description', content: 'Patru interfețe. O singură experiență de festival.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: StartMenu,
});

function StartMenu() {
  return (
    <main className="site-width workspace">
      <div className="mb-12 max-w-3xl">
        <p className="eyebrow mb-4">Alege unde vrei să mergi</p>
        <h1 className="display text-[44px] sm:text-[72px]">Patru ecrane.<br /><span className="text-muted-foreground">O singură experiență.</span></h1>
        <p className="mt-6 text-[17px] leading-relaxed text-muted-foreground">Fiecare opțiune arată ce vede un participant într-un anumit moment: acasă pe telefon, la poartă, la bar și la chioșcurile din festival.</p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {interfaces.map(i => (
          <Link key={i.to} to={i.to} className="menu-card group">
            <div className="flex items-start justify-between">
              <span className="flex size-16 items-center justify-center rounded-2xl bg-primary text-ink"><i.icon size={30} strokeWidth={1.5} /></span>
              <span className="flex items-center gap-3 font-mono text-sm text-muted-foreground">{i.number}<ArrowUpRight size={22} className="interface-arrow" /></span>
            </div>
            <h2 className="display mt-10 text-[40px] sm:text-[48px]">{i.name}</h2>
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><MapPin size={14} />{i.where}</p>
            <p className="mt-5 text-[16px] leading-relaxed text-foreground/90">{i.long}</p>
            <ul className="mt-6 grid gap-2.5 sm:grid-cols-2">
              {i.points.map(point => (
                <li key={point} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                  <Check size={16} className="mt-0.5 shrink-0 text-primary" />{point}
                </li>
              ))}
            </ul>
            <span className="mt-8 inline-flex h-12 w-fit items-center gap-2 rounded-full bg-foreground px-6 text-[15px] font-medium text-white">Deschide {i.name.toLowerCase()}<ArrowUpRight size={16} /></span>
          </Link>
        ))}
      </div>
    </main>
  );
}
