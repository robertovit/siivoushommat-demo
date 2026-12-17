import { useMemo, useRef, useState } from 'react';
import { MIN, WEEKDAY_SHORT, formatDateFi } from '../lib/dates';
import { activeMs } from '../lib/pauses';
import { buildContext, type Snapshot } from '../scheduler/context';
import { buildEstimator, median } from '../scheduler/estimates';
import { type DurationStats, type TaskDurations, type WorkTypeStats, taskRuns, weekdayWork, workTypeStats } from '../scheduler/taskStats';
import { Sheet } from '../ui/Sheet';
import { daysLabel } from '../ui/format';

/** Tilastot > Työajat: työtyyppien yleiskuva, vaihteluvälit kohteittain ja yksittäisen työn kortti. */
export function WorkStats({ snap, today }: { snap: Snapshot; today: string }) {
  const runs = useMemo(() => taskRuns(snap), [snap]);
  const types = useMemo(() => workTypeStats(snap, runs), [snap, runs]);
  const ctx = useMemo(() => buildContext(snap), [snap]);
  const weekdays = useMemo(() => weekdayWork(snap, ctx, today), [snap, ctx, today]);
  const [typeKey, setTypeKey] = useState<string>();
  const [openTask, setOpenTask] = useState<string>();
  const rangesRef = useRef<HTMLDivElement>(null);

  if (types.length === 0)
    return (
      <div className="card">
        <p className="muted small" style={{ margin: 0 }}>
          Ei vielä kellotuksia. Kellota töitä Tänään-näkymässä, niin työajat näkyvät täällä.
        </p>
      </div>
    );

  const selected = types.find((t) => t.type === typeKey) ?? types[0];
  const totalRuns = types.reduce((sum, t) => sum + t.all.n, 0);
  const firstDate = [...runs.values()].flat().reduce((min, r) => (r.date < min ? r.date : min), today);
  const detail = openTask ? types.flatMap((t) => t.tasks).find((t) => t.task.id === openTask) : undefined;

  const pickType = (type: string) => {
    setTypeKey(type);
    rangesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <p className="muted small" style={{ margin: '0 0 8px' }}>
        Kellotukset {formatDateFi(firstDate).split(' ')[1]} alkaen · {totalRuns} kertaa
      </p>

      <h2>Työtyypit yhdellä silmäyksellä</h2>
      <div className="type-cards">
        {types.slice(0, 4).map((t) => (
          <TypeCard key={t.type} t={t} on={t.type === selected.type} onClick={() => pickType(t.type)} />
        ))}
      </div>
      <p className="muted small" style={{ margin: '0 0 4px' }}>
        Jokainen piste on yksi kellotus, viiva mediaani. Kortista näet kohteiden vertailun.
      </p>

      <div ref={rangesRef} style={{ scrollMarginTop: 12 }}>
        <h2>Vaihteluvälit kohteittain</h2>
        <div className="chips chips-scroll" role="group" aria-label="Työtyyppi">
          {types.map((t) => (
            <button key={t.type} type="button" className={`chip${t.type === selected.type ? ' on' : ''}`} aria-pressed={t.type === selected.type} onClick={() => setTypeKey(t.type)}>
              {t.label}
            </button>
          ))}
        </div>
        <RangeCard t={selected} onOpen={setOpenTask} />
        <Insight t={selected} />
      </div>

      <WeekdayCard weekdays={weekdays} />

      <AllTasksTable snap={snap} />

      {detail && (
        <Sheet onClose={() => setOpenTask(undefined)}>
          <TaskDetail d={detail} snap={snap} types={types} onOpen={setOpenTask} onClose={() => setOpenTask(undefined)} />
        </Sheet>
      )}
    </>
  );
}

const r = (x: number) => Math.round(x);

/** Akselin rajat ja jaot: tasaluvut, korkeintaan viisi väliä */
export function axis(lo: number, hi: number, zero = false): { lo: number; hi: number; ticks: number[] } {
  const from = zero ? 0 : lo;
  const step = [1, 2, 5, 10, 20, 30, 60, 120].find((st) => Math.ceil(hi / st) - Math.floor(from / st) <= 5) ?? 240;
  const a = Math.floor(from / step) * step;
  let b = Math.ceil(hi / step) * step;
  if (b === a) b = a + step;
  const ticks: number[] = [];
  for (let v = a; v <= b; v += step) ticks.push(v);
  return { lo: a, hi: b, ticks };
}

function TypeCard({ t, on, onClick }: { t: WorkTypeStats; on: boolean; onClick: () => void }) {
  const ax = axis(0, t.all.max, true);
  const p = (v: number) => ((v - ax.lo) / (ax.hi - ax.lo)) * 100;
  return (
    <button type="button" className={`type-card${on ? ' on' : ''}`} onClick={onClick} aria-label={`${t.label}: tyypillisesti ${r(t.all.median)} min, vaihtelu ${r(t.all.min)}–${r(t.all.max)} min, ${t.all.n} kertaa`}>
      <span className="muted small">{t.label}</span>
      <span>
        <b className="big-num">{r(t.all.median)}</b> <span className="muted small">min</span>
      </span>
      <span className="strip" aria-hidden="true">
        {[...t.allRuns]
          .sort((a, b) => a - b)
          .map((v, i) => (
            <span key={i} className="strip-dot" style={{ left: `${p(v)}%`, top: 4 + (i % 3) * 7 }} />
          ))}
        <span className="strip-med" style={{ left: `${p(t.all.median)}%` }} />
      </span>
      <span className="strip-axis muted" aria-hidden="true">
        <span>0</span>
        <span>{ax.hi}</span>
      </span>
      <span className="muted small">
        {r(t.all.min)}–{r(t.all.max)} min · {t.all.n} kertaa
      </span>
    </button>
  );
}

/** Vaihteluväli (nopein–hitain), mediaani pisteenä ja keskiarvo viivana */
function RangeTrack({ s, lo, hi, ticks }: { s: DurationStats; lo: number; hi: number; ticks: number[] }) {
  const p = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <span className="rtrack" aria-hidden="true">
      {ticks.map((t) => (
        <span key={t} className="rgrid" style={{ left: `${p(t)}%` }} />
      ))}
      <span className="rbar" style={{ left: `${p(s.min)}%`, width: `${p(s.max) - p(s.min)}%` }} />
      {s.n > 1 && <span className="rmean" style={{ left: `${p(s.mean)}%` }} />}
      <span className="rmed" style={{ left: `${p(s.median)}%` }} />
    </span>
  );
}

function AxisRow({ lo, hi, ticks, nameW, unit = 'min' }: { lo: number; hi: number; ticks: number[]; nameW: number; unit?: string }) {
  const p = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="rrow raxis muted" aria-hidden="true">
      <span style={{ width: nameW, flex: 'none' }} />
      <span className="rtrack">
        {ticks.map((t) => (
          <span key={t} className="rtick" style={{ left: `${p(t)}%` }}>
            {unit === 'h' ? t / 60 : t}
          </span>
        ))}
      </span>
      <span className="rval">{unit}</span>
    </div>
  );
}

function RangeLegend() {
  return (
    <div className="rlegend muted">
      <span>
        <span className="rbar-sw" /> vaihteluväli (nopein–hitain)
      </span>
      <span>
        <span className="rmed-sw" /> mediaani
      </span>
      <span>
        <span className="rmean-sw" /> keskiarvo
      </span>
    </div>
  );
}

function RangeCard({ t, onOpen }: { t: WorkTypeStats; onOpen: (taskId: string) => void }) {
  const ax = axis(t.all.min, t.all.max);
  return (
    <div className="card">
      <div className="spread" style={{ alignItems: 'baseline', marginBottom: 6 }}>
        <h3 style={{ fontFamily: 'inherit', fontSize: 16 }}>{t.type}</h3>
        <span className="muted small">
          {t.tasks.length} {t.tasks.length === 1 ? 'kohde' : 'kohdetta'}
        </span>
      </div>
      <AxisRow {...ax} nameW={112} />
      {t.tasks.map((d) => (
        <button
          key={d.task.id}
          type="button"
          className="rrow"
          onClick={() => onOpen(d.task.id)}
          aria-label={`${d.site?.name ?? '?'}: tyypillisesti ${r(d.stats.median)} min, vaihtelu ${r(d.stats.min)}–${r(d.stats.max)} min, keskiarvo ${r(d.stats.mean)} min, ${d.stats.n} kertaa`}
        >
          <span className="rname" style={{ width: 112 }}>
            {d.site?.name ?? '?'}
          </span>
          <RangeTrack s={d.stats} {...ax} />
          <span className="rval">
            <b>{r(d.stats.median)}</b> <span className="muted">min</span>
          </span>
        </button>
      ))}
      <RangeLegend />
    </div>
  );
}

/** Vaihtelevin ja tasaisin kohde, kun vertailtavaa on (vähintään kaksi kohdetta, joissa 3+ kertaa) */
function Insight({ t }: { t: WorkTypeStats }) {
  const enough = t.tasks.filter((d) => d.stats.n >= 3);
  if (enough.length < 2) return null;
  const spread = (d: TaskDurations) => d.stats.max - d.stats.min;
  const most = enough.reduce((a, b) => (spread(b) > spread(a) ? b : a));
  const least = enough.reduce((a, b) => (spread(b) < spread(a) ? b : a));
  if (most === least) return null;
  return (
    <div className="tip">
      <span aria-hidden="true">📊</span>
      <span>
        <b>{most.site?.name} vaihtelee eniten</b> ({r(most.stats.min)}–{r(most.stats.max)} min). Tasaisin on {least.site?.name} ({r(least.stats.min)}–{r(least.stats.max)} min).
      </span>
    </div>
  );
}

function WeekdayCard({ weekdays }: { weekdays: ReturnType<typeof weekdayWork> }) {
  const rows = weekdays.filter((w) => w.stats);
  if (rows.length === 0) return null;
  const ax = axis(Math.min(...rows.map((w) => w.stats!.min)), Math.max(...rows.map((w) => w.stats!.max)));
  // Tasatunnit akselille
  const lo = Math.floor(ax.lo / 60) * 60;
  const hi = Math.ceil(ax.hi / 60) * 60 || 60;
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += 60) ticks.push(v);
  const heaviest = rows.reduce((a, b) => (b.stats!.median > a.stats!.median ? b : a));
  const lightest = rows.reduce((a, b) => (b.stats!.median < a.stats!.median ? b : a));
  return (
    <>
      <h2>Kellotettua työtä päivässä</h2>
      <div className="card">
        <AxisRow lo={lo} hi={hi} ticks={ticks} nameW={24} unit="h" />
        {rows.map((w) => (
          <div
            key={w.weekday}
            className="rrow"
            role="img"
            aria-label={`${WEEKDAY_SHORT[w.weekday]}: tyypillisesti ${hm(w.stats!.median)} h kellotettua työtä, vaihtelu ${hm(w.stats!.min)}–${hm(w.stats!.max)}, ${w.stats!.n} päivää`}
          >
            <span className="rname" style={{ width: 24, fontWeight: 700 }}>
              {WEEKDAY_SHORT[w.weekday]}
            </span>
            <RangeTrack s={w.stats!} lo={lo} hi={hi} ticks={ticks} />
            <span className="rval">
              <b>{hm(w.stats!.median)}</b> h
            </span>
          </div>
        ))}
        {rows.length > 1 && heaviest !== lightest && (
          <p className="small" style={{ margin: '6px 0 0' }}>
            {cap(WEEKDAY_LONG[heaviest.weekday])} on raskain ({hm(heaviest.stats!.median)} h), {WEEKDAY_LONG[lightest.weekday]} kevein ({hm(lightest.stats!.median)} h).
          </p>
        )}
      </div>
    </>
  );
}

const WEEKDAY_LONG = ['', 'maanantai', 'tiistai', 'keskiviikko', 'torstai', 'perjantai'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const hm = (min: number) => `${Math.floor(Math.round(min) / 60)}:${String(Math.round(min) % 60).padStart(2, '0')}`;

/** Yhden työn kortti: tunnusluvut, jakauma ja kerta kerralta */
function TaskDetail({ d, snap, types, onOpen, onClose }: { d: TaskDurations; snap: Snapshot; types: WorkTypeStats[]; onOpen: (id: string) => void; onClose: () => void }) {
  const s = d.stats;
  const est = d.task.estimateMin;
  const ax = axis(Math.min(s.min, est), Math.max(s.max, est));
  const p = (v: number) => ((v - ax.lo) / (ax.hi - ax.lo)) * 100;
  // Jakauma: saman minuuttimäärän kerrat pinotaan
  const stack = new Map<number, number>();
  const dots = d.runs.map((run) => {
    const v = r(run.min);
    const k = stack.get(v) ?? 0;
    stack.set(v, k + 1);
    return { v, k };
  });
  const others = types.flatMap((t) => t.tasks).filter((o) => o.task.siteId === d.task.siteId && o.task.id !== d.task.id);
  const days = d.task.preferredDays.length ? daysLabel(d.task.preferredDays) : '';
  const last = d.runs[d.runs.length - 1];

  return (
    <div className="task-detail">
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="muted small">
            {d.site?.name}
            {days && ` · ${days}`}
          </div>
          <h3 style={{ fontSize: 22, margin: '2px 0 0' }}>{d.task.name}</h3>
        </div>
        <button type="button" className="btn ghost sm" aria-label="Sulje" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="row" style={{ alignItems: 'baseline', gap: 10, margin: '10px 0' }}>
        <b style={{ fontSize: 44, lineHeight: 1 }}>
          {r(s.median)}
          <span style={{ fontSize: 20, fontWeight: 500 }}> min</span>
        </b>
        <span className="muted small">
          tyypillisesti
          <br />
          {s.n} {s.n === 1 ? 'kerta' : 'kertaa'} · arvio {est} min
        </span>
      </div>

      <div className="stat-tiles">
        <Tile label="Nopein" value={r(s.min)} />
        <Tile label="Keskiarvo" value={r(s.mean)} />
        <Tile label="Hitain" value={r(s.max)} />
        <Tile label="Hajonta" value={s.n > 1 ? `±${r(s.sd)}` : '–'} />
      </div>

      <h4 className="detail-h">Jakauma · jokainen kellotus pisteenä</h4>
      <div className="dist" role="img" aria-label={`Kellotukset: ${[...d.runs].map((x) => r(x.min)).sort((a, b) => a - b).join(', ')} min. Mediaani ${r(s.median)}, arvio ${est}.`}>
        {ax.ticks.map((t) => (
          <span key={t} className="rgrid" style={{ left: `${p(t)}%` }} />
        ))}
        <span className="dist-est" style={{ left: `${p(est)}%` }} />
        <span className="dist-med" style={{ left: `${p(s.median)}%` }} />
        {dots.map((x, i) => (
          <span key={i} className="dist-dot" style={{ left: `${p(x.v)}%`, bottom: 6 + x.k * 14 }} />
        ))}
      </div>
      <div className="dist-axis muted" aria-hidden="true">
        {ax.ticks.map((t, i) => (
          <span key={t} style={{ left: `${p(t)}%`, transform: i === 0 ? 'none' : i === ax.ticks.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}>
            {t}
          </span>
        ))}
      </div>
      <div className="rlegend muted">
        <span>
          <span className="rmed-sw line" /> mediaani {r(s.median)}
        </span>
        <span>
          <span className="est-sw" /> arvio {est}
        </span>
      </div>

      {d.runs.length >= 2 && (
        <>
          <h4 className="detail-h">Kerta kerralta</h4>
          <RunLine runs={d.runs.slice(-12)} est={est} />
          <p className="small" style={{ margin: '4px 0 0' }}>
            Viimeksi {formatDateFi(last.date)}: {r(last.min)} min ({r(last.min) === r(s.median) ? 'tyypillinen' : r(last.min) < s.median ? `${r(s.median - last.min)} min nopeampi kuin tyypillisesti` : `${r(last.min - s.median)} min hitaampi kuin tyypillisesti`}).
          </p>
        </>
      )}

      {others.length > 0 && (
        <>
          <h4 className="detail-h">Muut työt tässä kohteessa</h4>
          <MiniRanges items={others} onOpen={onOpen} />
        </>
      )}
      <VisitLine snap={snap} siteId={d.task.siteId} />
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="stat-tile">
      <span className="muted">{label}</span>
      <b>{value}</b>
    </div>
  );
}

function RunLine({ runs, est }: { runs: { date: string; min: number }[]; est: number }) {
  const W = 330;
  const H = 130;
  const x0 = 30;
  const x1 = W - 14;
  const y0 = 12;
  const y1 = 104;
  const ax = axis(Math.min(est, ...runs.map((x) => x.min)), Math.max(est, ...runs.map((x) => x.min)));
  const X = (i: number) => x0 + ((x1 - x0) * i) / Math.max(1, runs.length - 1);
  const Y = (v: number) => y1 - ((v - ax.lo) / (ax.hi - ax.lo)) * (y1 - y0);
  // Päivämäärät: kaikki, jos mahtuu, muuten joka toinen ja viimeinen
  const showDate = (i: number) => runs.length <= 6 || i % 2 === (runs.length - 1) % 2;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Kerta kerralta: ${runs.map((x) => `${formatDateFi(x.date).split(' ')[1]} ${r(x.min)} min`).join(', ')}`} className="runline">
      {ax.ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={Y(t)} y2={Y(t)} className="rl-grid" />
          <text x={x0 - 6} y={Y(t) + 4} textAnchor="end" className="rl-text">
            {t}
          </text>
        </g>
      ))}
      <line x1={x0} x2={x1} y1={Y(est)} y2={Y(est)} className="rl-est" />
      <polyline points={runs.map((x, i) => `${X(i)},${Y(x.min)}`).join(' ')} className="rl-line" />
      {runs.map((x, i) => (
        <circle key={i} cx={X(i)} cy={Y(x.min)} r={5} className="rl-dot" />
      ))}
      <text x={X(runs.length - 1)} y={Y(runs[runs.length - 1].min) - 10} textAnchor="middle" className="rl-val">
        {r(runs[runs.length - 1].min)}
      </text>
      {runs.map((x, i) =>
        showDate(i) ? (
          <text key={i} x={X(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === runs.length - 1 ? 'end' : 'middle'} className="rl-text">
            {formatDateFi(x.date).split(' ')[1]}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function MiniRanges({ items, onOpen }: { items: TaskDurations[]; onOpen: (id: string) => void }) {
  const ax = axis(0, Math.max(...items.map((d) => d.stats.max)), true);
  return (
    <div>
      {items.map((d) => (
        <button key={d.task.id} type="button" className="rrow" onClick={() => onOpen(d.task.id)} aria-label={`${d.task.name}: tyypillisesti ${r(d.stats.median)} min, vaihtelu ${r(d.stats.min)}–${r(d.stats.max)}`}>
          <span className="rname" style={{ width: 120 }}>
            {d.task.name}
          </span>
          <RangeTrack s={d.stats} lo={ax.lo} hi={ax.hi} ticks={[]} />
          <span className="rval" style={{ width: 70 }}>
            <b>{r(d.stats.median)}</b>{' '}
            <span className="muted">
              {r(d.stats.min)}–{r(d.stats.max)}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Kohteen käynnin tyypillinen kokonaiskesto (aiempi "Käynnit kohteittain" -rivi) */
function VisitLine({ snap, siteId }: { snap: Snapshot; siteId: string }) {
  const durations = snap.visits
    .filter((v) => v.siteId === siteId && v.end)
    .map((v) => activeMs(v.start, v.end!, snap.days.find((d) => d.date === v.date)?.pauses ?? []) / MIN);
  if (!durations.length) return null;
  return (
    <p className="muted small" style={{ margin: '10px 0 0' }}>
      Käynti kohteessa kestää tyypillisesti {r(median(durations.slice(-10)))} min ({durations.length} käyntiä).
    </p>
  );
}

/** Aiempi pitkä "Tehtävien kestot" -taulukko ja käynnit kohteittain, oletuksena suljettuina */
function AllTasksTable({ snap }: { snap: Snapshot }) {
  const est = useMemo(() => buildEstimator(snap), [snap]);
  const taskRows = snap.tasks
    .map((t) => {
      const samples = est.samples(t.id);
      return {
        t,
        site: snap.sites.find((s) => s.id === t.siteId)?.name ?? '?',
        n: samples.length,
        med: samples.length ? median(samples) : NaN,
        min: samples.length ? Math.min(...samples) : NaN,
        max: samples.length ? Math.max(...samples) : NaN,
      };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => a.site.localeCompare(b.site) || a.t.order - b.t.order);
  const siteRows = snap.sites
    .map((s) => {
      const durations = snap.visits.filter((v) => v.siteId === s.id && v.end).map((v) => activeMs(v.start, v.end!, snap.days.find((d) => d.date === v.date)?.pauses ?? []) / MIN);
      return { s, n: durations.length, med: durations.length ? median(durations.slice(-10)) : NaN };
    })
    .filter((x) => x.n > 0);
  return (
    <>
      <details className="fold">
        <summary>
          <span className="grow">
            <b>Kaikki työt taulukkona</b>
            <span className="muted small"> {taskRows.length} työtä · tyypillinen, vaihtelu ja kerrat (viimeiset 8)</span>
          </span>
          <span className="fold-open">Näytä</span>
        </summary>
        <table>
          <thead>
            <tr>
              <th>Työ</th>
              <th className="num">Tyypillinen</th>
              <th className="num">Vaihtelu</th>
              <th className="num">n</th>
            </tr>
          </thead>
          <tbody>
            {taskRows.map((x) => (
              <tr key={x.t.id}>
                <td>
                  {x.t.name}
                  <div className="muted small">{x.site}</div>
                </td>
                <td className="num">{r(x.med)} min</td>
                <td className="num">
                  {r(x.min)}–{r(x.max)}
                </td>
                <td className="num">{x.n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {siteRows.length > 0 && (
        <details className="fold">
          <summary>
            <span className="grow">
              <b>Käynnit kohteittain</b>
              <span className="muted small"> {siteRows.length} kohdetta · käynnin tyypillinen kesto</span>
            </span>
            <span className="fold-open">Näytä</span>
          </summary>
          <table>
            <tbody>
              {siteRows.map((x) => (
                <tr key={x.s.id}>
                  <td>{x.s.name}</td>
                  <td className="num">{r(x.med)} min</td>
                  <td className="num muted">{x.n} käyntiä</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
