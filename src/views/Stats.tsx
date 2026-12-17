import { useMemo, useState } from 'react';
import { MIN, addDays, formatClock, formatDateFi, isoWeekNumber, toISODate, weekDates } from '../lib/dates';
import { buildContext, type Snapshot } from '../scheduler/context';
import { PARTS, PART_LABEL, dayBreakdown, longestTravel } from '../scheduler/dayBreakdown';
import { HistoryStats } from './StatsHistory';
import { WorkStats } from './StatsWork';

type Section = 'days' | 'work' | 'history';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'days', label: 'Päivät' },
  { id: 'work', label: 'Työajat' },
  { id: 'history', label: 'Historia' },
];
const SECTION_KEY = 'tilastot-osio';

export function StatsView({ snap }: { snap: Snapshot }) {
  const [section, setSection] = useState<Section>(() => {
    const v = localStorage.getItem(SECTION_KEY);
    return v === 'work' || v === 'history' ? v : 'days';
  });
  const today = toISODate(new Date());
  const pick = (s: Section) => {
    setSection(s);
    localStorage.setItem(SECTION_KEY, s);
  };
  return (
    <>
      <h1>Tilastot</h1>
      <div className="seg three" role="group" aria-label="Tilastojen osio">
        {SECTIONS.map((x) => (
          <button key={x.id} type="button" className={section === x.id ? 'on' : ''} aria-pressed={section === x.id} onClick={() => pick(x.id)}>
            {x.label}
          </button>
        ))}
      </div>
      {section === 'days' && <DaysStats snap={snap} />}
      {section === 'work' && <WorkStats snap={snap} today={today} />}
      {section === 'history' && <HistoryStats snap={snap} today={today} />}
    </>
  );
}

/** Päivät: viikon päiväjana, valittu päivä lähemmin ja siirtymät */
function DaysStats({ snap }: { snap: Snapshot }) {
  const [ref, setRef] = useState(toISODate(new Date()));
  const [sel, setSel] = useState(toISODate(new Date()));
  const ctx = useMemo(() => buildContext(snap), [snap]);
  const dates = weekDates(ref);
  const now = Date.now();

  // Päiväjana: jokainen päivä osioihin jaettuna
  const days = dates.map((d) => ({ d, status: ctx.statusOf(d), bd: dayBreakdown(snap, d, now), done: snap.logs.filter((l) => l.date === d && l.done).length }));
  const withData = days.filter((x) => x.bd);
  const today0 = toISODate(new Date());
  const selected = days.find((x) => x.d === sel && x.bd) ?? days.find((x) => x.d === today0 && x.bd) ?? withData[withData.length - 1];

  // Akseli: työaika, tarvittaessa laajennettuna kirjauksiin
  const hourOf = (ms: number) => {
    const t = new Date(ms);
    return t.getHours() + t.getMinutes() / 60;
  };
  let axisFrom = Number(snap.settings.workStart.split(':')[0]);
  let axisTo = Math.ceil(atHours(snap.settings.workEnd));
  for (const { bd } of withData) {
    axisFrom = Math.min(axisFrom, Math.floor(hourOf(bd!.start)));
    axisTo = Math.max(axisTo, Math.ceil(hourOf(bd!.end)));
  }
  const span = Math.max(1, axisTo - axisFrom);
  const pos = (ms: number) => ((hourOf(ms) - axisFrom) / span) * 100;
  const hours = Array.from({ length: span + 1 }, (_, i) => axisFrom + i);

  const weekTravel = withData.reduce((sum, x) => sum + x.bd!.totals.travel, 0);
  const longest = longestTravel(withData.map((x) => x.bd!));
  const siteName = (id?: string) => snap.sites.find((s) => s.id === id)?.name ?? '?';

  return (
    <>
      <div className="spread">
        <button className="btn ghost sm" aria-label="Edellinen viikko" onClick={() => setRef(addDays(ref, -7))}>
          ‹
        </button>
        <h2 style={{ margin: 0 }}>Mihin päivä meni · vk {isoWeekNumber(ref)}</h2>
        <button className="btn ghost sm" aria-label="Seuraava viikko" onClick={() => setRef(addDays(ref, 7))}>
          ›
        </button>
      </div>
      <div className="card">
        <div className="tl-hours">
          {hours.map((h) => (
            <span key={h} style={{ left: `${((h - axisFrom) / span) * 100}%` }}>
              {h}
            </span>
          ))}
        </div>
        {days.map((x) => {
          const label = formatDateFi(x.d).split(' ')[0];
          if (x.status !== 'normal' || !x.bd)
            return (
              <div className="tl-row" key={x.d}>
                <span className="tl-day">{label}</span>
                <div className="tl-off muted">{x.status !== 'normal' ? STATUS_LABEL[x.status] : 'ei kirjauksia'}</div>
              </div>
            );
          return (
            <button type="button" key={x.d} className={`tl-row${x.d === selected?.d ? ' sel' : ''}`} onClick={() => setSel(x.d)}>
              <span className="tl-day">{label}</span>
              <div className="tl-track">
                {x.bd.slices.map((sl, i) => (
                  <span key={i} className={`part-${sl.part}`} style={{ left: `${pos(sl.start)}%`, width: `${pos(sl.end) - pos(sl.start)}%` }} />
                ))}
              </div>
            </button>
          );
        })}
        <div className="tl-legend">
          {PARTS.map((p) => (
            <span key={p}>
              <span className={`swatch part-${p}`} />
              {PART_LABEL[p]}
            </span>
          ))}
        </div>
      </div>

      {selected?.bd && (
        <div className="card">
          <div className="spread">
            <h2 style={{ margin: 0 }}>{formatDateFi(selected.d)} lähemmin</h2>
            <span className="muted small">
              {formatClock(selected.bd.start)}–{formatClock(selected.bd.end)}
            </span>
          </div>
          <div className="part-bar">
            {PARTS.filter((p) => selected.bd!.totals[p] > 0).map((p) => (
              <span key={p} className={`part-${p}`} style={{ flex: selected.bd!.totals[p] }} />
            ))}
          </div>
          {PARTS.map((p) => {
            const total = PARTS.reduce((sum, q) => sum + selected.bd!.totals[q], 0);
            const m = selected.bd!.totals[p];
            return (
              <div className="part-row" key={p}>
                <span className={`swatch part-${p}`} />
                <span className="name">{PART_LABEL[p]}</span>
                <b>{fmtH(m)} h</b>
                <span className="pct">{Math.round((m / total) * 100)} %</span>
              </div>
            );
          })}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Töitä tehty: {selected.done}
          </p>
        </div>
      )}

      {weekTravel > 0 && (
        <div className="tip">
          <span aria-hidden="true">🚶</span>
          <span>
            Siirtymiin kului viikolla <b>{fmtH(weekTravel)} h</b>.
            {longest && (
              <>
                {' '}
                Pisin väli: {siteName(longest.fromSiteId)} → {siteName(longest.toSiteId)} ({Math.round((longest.end - longest.start) / MIN)} min).
              </>
            )}
          </span>
        </div>
      )}

    </>
  );
}

const STATUS_LABEL: Record<string, string> = { holiday: 'arkipyhä', vacation: 'loma', sick: 'sairas', weekend: '–' };

const atHours = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h + m / 60;
};

function fmtH(min: number) {
  const r = Math.max(0, Math.round(min));
  const h = Math.floor(r / 60);
  const m = r % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}
