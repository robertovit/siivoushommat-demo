import { useEffect, useState } from 'react';
import { track } from './db/usage';
import { ErrorScreen } from './ui/ErrorScreen';
import { TimerBar, runningTimer } from './ui/TimerBar';
import { Toaster } from './ui/toast';
import { useSnapshot } from './ui/hooks';
import { SettingsView } from './views/Settings';
import { SitesView } from './views/Sites';
import { StatsView } from './views/Stats';
import { TodayView } from './views/Today';
import { WeekView } from './views/Week';

const ICON_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const TABS = [
  {
    id: 'today',
    label: 'Tänään',
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    ),
  },
  {
    id: 'week',
    label: 'Viikko',
    icon: (
      <svg {...ICON_PROPS}>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M4 10h16M9 3v4M15 3v4" />
      </svg>
    ),
  },
  {
    id: 'sites',
    label: 'Kohteet',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M4 20V6l8-3v17M12 9h8v11M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2" />
      </svg>
    ),
  },
  {
    id: 'stats',
    label: 'Tilastot',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M5 20V11M12 20V5M19 20v-6" />
      </svg>
    ),
  },
  {
    id: 'settings',
    label: 'Asetukset',
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
      </svg>
    ),
  },
] as const;

type TabId = (typeof TABS)[number]['id'];

function initialTab(): TabId {
  const h = location.hash.slice(1).split('/')[0]; // esim. #settings/vapaapaivat
  return (TABS.find((t) => t.id === h)?.id ?? 'today') as TabId;
}

export function App() {
  const [tab, setTab] = useState<TabId>(initialTab);
  const { snap, error } = useSnapshot();

  useEffect(() => {
    // Alasivun osoite (#settings/…) säilyy, jos sivu ladataan uudelleen alasivulla
    if (location.hash.slice(1).split('/')[0] !== tab) history.replaceState(null, '', `#${tab}`);
    window.scrollTo(0, 0);
    if (tab !== 'week') track(`view.${tab}`); // viikko/kuukausi kirjataan WeekView'ssä
  }, [tab]);

  useEffect(() => {
    track('app.open');
    const onVisible = () => document.visibilityState === 'visible' && track('app.open');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Kellopalkin korkeus CSS-muuttujaksi, jotta sisältö ja kartta väistävät sitä
  const barOn = !!snap && !!runningTimer(snap);
  useEffect(() => {
    document.documentElement.style.setProperty('--bar-h', barOn ? '62px' : '0px');
  }, [barOn]);

  if (error) return <ErrorScreen error={error} />;

  return (
    <>
      <main className="app">
        <div className="banner info small">Demoversio: kohteet, osoitteet ja kirjaukset ovat keksittyjä. Tiedot tallentuvat vain tähän selaimeen.</div>
        {!snap ? (
          <Loading />
        ) : tab === 'today' ? (
          <TodayView snap={snap} />
        ) : tab === 'week' ? (
          <WeekView snap={snap} />
        ) : tab === 'sites' ? (
          <SitesView snap={snap} />
        ) : tab === 'stats' ? (
          <StatsView snap={snap} />
        ) : (
          <SettingsView snap={snap} />
        )}
      </main>
      <Toaster />
      {snap && <TimerBar snap={snap} />}
      <nav className="nav">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            <span className="ic" aria-hidden>
              {t.icon}
            </span>
            {t.label}
          </button>
        ))}
      </nav>
    </>
  );
}

function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(id);
  }, []);
  if (!slow) return <p className="muted">Ladataan…</p>;
  return <ErrorScreen error={new Error('Tietojen lataus kestää poikkeuksellisen kauan.')} />;
}
