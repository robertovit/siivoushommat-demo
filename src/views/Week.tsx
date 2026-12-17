import { useEffect, useMemo, useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import { type Site, type Task, addonBadge, isAddon, isPlus } from '../db/schema';
import { addDays, formatDateFi, isoWeekNumber, toISODate, weekDates, weekday } from '../lib/dates';
import { holidayName } from '../lib/holidays';
import { buildContext, isActiveMonth, nextActiveWeek, type Snapshot } from '../scheduler/context';
import { buildEstimator } from '../scheduler/estimates';
import { type TaskStatus, taskStatus } from '../scheduler/obligations';
import { siteColumns } from '../scheduler/receipt';
import { daysLabel, freqLabel } from '../ui/format';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/toast';
import { MonthView } from './Month';
import { ReceiptSheet } from './Receipt';

const DAY_LETTERS = ['M', 'T', 'K', 'T', 'P'];

export function WeekView({ snap }: { snap: Snapshot }) {
  const [mode, setMode] = useState<'week' | 'month'>(() => (sessionStorage.getItem('weekMode') === 'month' ? 'month' : 'week'));
  const choose = (m: 'week' | 'month') => {
    sessionStorage.setItem('weekMode', m);
    setMode(m);
  };
  useEffect(() => {
    track(mode === 'month' ? 'view.month' : 'view.week');
  }, [mode]);
  return (
    <>
      <div className="seg">
        <button className={mode === 'week' ? 'on' : ''} onClick={() => choose('week')}>
          Viikko
        </button>
        <button className={mode === 'month' ? 'on' : ''} onClick={() => choose('month')}>
          Kuukausi
        </button>
      </div>
      {mode === 'week' ? <WeekGrid snap={snap} onMonth={() => choose('month')} /> : <MonthView snap={snap} />}
    </>
  );
}

function WeekGrid({ snap, onMonth }: { snap: Snapshot; onMonth: () => void }) {
  const today = toISODate(new Date());
  const [ref, setRef] = useState(today);
  const [selected, setSelected] = useState<Task | null>(null);
  const [receiptSite, setReceiptSite] = useState<Site | null>(null);
  const dates = weekDates(ref);
  // Tilanne lasketaan viikon "nykyhetkestä": kuluvalla viikolla tänään, muuten viikon maanantai/perjantai
  const asOf = today < dates[0] ? dates[0] : today > dates[4] ? dates[4] : today;
  const isPast = today > dates[4];

  const ctx = useMemo(() => buildContext(snap), [snap]);
  const est = useMemo(() => buildEstimator(snap), [snap]);
  const statuses = useMemo(
    () => snap.tasks.filter((t) => t.active).map((t) => taskStatus(t, asOf, ctx)),
    [snap, asOf, ctx],
  );

  const weeklyLeft = statuses.filter((s) => s.task.frequency.type === 'weekly' && s.remaining > 0);
  const monthlyLeft = statuses.filter((s) => s.task.frequency.type === 'monthly' && s.remaining > 0);
  const overdueCount = statuses.filter((s) => s.overdue > 0).length;
  const leftMin = weeklyLeft.reduce((sum, s) => sum + s.remaining * est.typical(s.task.id), 0);

  const doneDates = (taskId: string) =>
    new Set(snap.logs.filter((l) => l.done && l.taskId === taskId && l.date >= dates[0] && l.date <= dates[4]).map((l) => l.date));

  return (
    <>
      <div className="spread">
        <button className="btn ghost sm" onClick={() => setRef(addDays(ref, -7))} aria-label="Edellinen viikko">
          ‹
        </button>
        <h1 style={{ margin: 0 }}>Viikko {isoWeekNumber(ref)}</h1>
        <button className="btn ghost sm" onClick={() => setRef(addDays(ref, 7))} aria-label="Seuraava viikko">
          ›
        </button>
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>
        {formatDateFi(dates[0])} – {formatDateFi(dates[4])}
        {ref !== today && dates[0] !== weekDates(today)[0] && (
          <>
            {' '}
            ·{' '}
            <a href="#week" onClick={() => setRef(today)}>
              tämä viikko
            </a>
          </>
        )}
      </p>
      <DayStrip snap={snap} dates={dates} ctx={ctx} today={today} />

      <div className="card">
        <div className="status-bar">
          <div>
            <div className="v">{weeklyLeft.reduce((s, x) => s + x.remaining, 0)}</div>
            <div className="k">viikkotyötä {isPast ? 'jäi' : 'jäljellä'}</div>
          </div>
          <div>
            <div className={`v ${overdueCount ? 'behind' : ''}`}>{overdueCount}</div>
            <div className="k">rästissä</div>
          </div>
          <button className="stat-link" onClick={onMonth} aria-label="Näytä kuukausityöt">
            <div className="v">{monthlyLeft.length}</div>
            <div className="k">kk-töitä tekemättä ›</div>
          </button>
        </div>
        {leftMin > 0 && <p className="muted small" style={{ margin: '8px 0 0', textAlign: 'center' }}>Viikkotöitä jäljellä noin {Math.round(leftMin / 6) / 10} h</p>}
      </div>

      {snap.sites.map((site) => {
        // Vain viikkotyöt; kuukausityöt ovat kuukausinäkymässä ja plussat pohjatyön rivillä
        const sts = statuses.filter((s) => s.task.siteId === site.id && s.task.frequency.type === 'weekly');
        if (!sts.length) return null;
        const left = sts.filter((s) => s.remaining > 0).length;
        const anyThisWeek = sts.some((s) => s.required > 0);
        return (
          <div className="card" key={site.id}>
            <div className="spread" style={{ marginBottom: 4 }}>
              <h3>{site.name}</h3>
              <div className="row" style={{ gap: 6 }}>
                {!anyThisWeek ? (
                  <span className="badge">Ei tällä viikolla</span>
                ) : left === 0 ? (
                  <span className="badge ok">Kaikki tehty</span>
                ) : (
                  <span className="badge">{left} tekemättä</span>
                )}
                {siteColumns(snap, site.id).length > 0 && (
                  <button className="btn ghost sm" onClick={() => {
                    setReceiptSite(site);
                    track('receipt.open');
                  }} aria-label={`Kuittauslista: ${site.name}`}>
                    📋 Kuittauslista
                  </button>
                )}
              </div>
            </div>
            {sts.map((s) => (
              <TaskLine key={s.task.id} s={s} dates={dates} done={doneDates(s.task.id)} ctx={ctx} today={today} onClick={() => setSelected(s.task)} addons={statuses.filter((a) => isPlus(a.task) && a.task.linkedTaskId === s.task.id)} />
            ))}
          </div>
        );
      })}

      {receiptSite && <ReceiptSheet snap={snap} site={receiptSite} refDate={asOf} onClose={() => setReceiptSite(null)} />}
      {selected && <TaskSheet snap={snap} task={selected} dates={dates} today={today} onClose={() => setSelected(null)} status={statuses.find((s) => s.task.id === selected.id)} />}
    </>
  );
}

function DayStrip({ snap, dates, ctx, today }: { snap: Snapshot; dates: string[]; ctx: ReturnType<typeof buildContext>; today: string }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
      {dates.map((d) => {
        const st = ctx.statusOf(d);
        const count = snap.logs.filter((l) => l.done && l.date === d).length;
        const label = st === 'holiday' ? holidayName(d) ?? 'Pyhä' : st === 'vacation' ? 'Loma' : st === 'sick' ? 'Sairas' : `${count} tehty`;
        return (
          <div key={d} className="card" style={{ flex: 1, padding: 8, margin: 0, textAlign: 'center', outline: d === today ? '2px solid var(--brand)' : undefined, opacity: st === 'normal' ? 1 : 0.6 }}>
            <div style={{ fontWeight: 700 }}>{['', 'ma', 'ti', 'ke', 'to', 'pe'][weekday(d)]}</div>
            <div className="small muted" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TaskLine({ s, dates, done, ctx, today, onClick, addons = [] }: { s: TaskStatus; dates: string[]; done: Set<string>; ctx: ReturnType<typeof buildContext>; today: string; onClick: () => void; addons?: TaskStatus[] }) {
  const t = s.task;
  const complete = s.remaining === 0;
  const countCls = s.overdue > 0 ? 'behind' : complete ? 'ahead' : '';
  return (
    <button className="week-task" onClick={onClick}>
      <div className="grow">
        <div>
          {t.name} {s.overdue > 0 && <span className="badge bad">Rästi</span>}
        </div>
        <div className="small muted">
          {freqLabel(t.frequency)}
          {t.preferredDays.length > 0 && <> · {daysLabel(t.preferredDays)}</>}
          {t.timeWindow && <> · klo {t.timeWindow.start.replace(/^0/, '')}–{t.timeWindow.end.replace(/^0/, '')}</>}
          {addons.map((a) => (
            <span key={a.task.id}>
              {' '}
              ·{' '}
              {a.remaining > 0 ? (
                <span className="tight">plus ehdolla</span>
              ) : (
                <>plus {a.lastDone ? formatDateFi(a.lastDone.date) : '–'}</>
              )}
            </span>
          ))}
          {t.frequency.type === 'weekly' && !s.activePeriod && <> · seuraavaksi {formatDateFi(addDays(nextActiveWeek(t, s.periodStart), (t.preferredDays[0] ?? 1) - 1))}</>}
        </div>
      </div>
      {t.frequency.type === 'weekly' && s.activePeriod && (
        <div className="dots">
          {dates.map((d, i) => {
            const st = ctx.statusOf(d);
            const cls = [
              'dot',
              (t.preferredDays as number[]).includes(i + 1) ? 'pref' : '',
              done.has(d) ? 'done' : '',
              st !== 'normal' ? 'off' : '',
              d === today ? 'today' : '',
            ].join(' ');
            return (
              <span key={d} className={cls}>
                {done.has(d) ? '✓' : DAY_LETTERS[i]}
              </span>
            );
          })}
        </div>
      )}
      {s.activePeriod ? (
        <span className={`count ${countCls}`}>
          {s.done}/{s.required}
        </span>
      ) : (
        <span className="count muted">–</span>
      )}
    </button>
  );
}

function TaskSheet({ snap, task, dates, today, onClose, status }: { snap: Snapshot; task: Task; dates: string[]; today: string; onClose: () => void; status?: TaskStatus }) {
  const site = snap.sites.find((s) => s.id === task.siteId);
  const periodLogs = status
    ? snap.logs.filter((l) => l.done && l.taskId === task.id && l.date >= status.periodStart && l.date <= status.periodEnd).sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const markable = dates.filter((d) => d <= today);
  const [date, setDate] = useState(markable.includes(today) ? today : markable[markable.length - 1] ?? today);
  // Lisätäpät (plus; jaksottainen vain vuorokuukausinaan), jotka tehdään tämän työn yhteydessä
  const addons = snap.tasks.filter((t) => t.active && isAddon(t) && t.linkedTaskId === task.id && (isPlus(t) || isActiveMonth(t, date)));
  const [withAddon, setWithAddon] = useState<Set<string>>(new Set());
  const addonLogs = (a: Task) => snap.logs.filter((l) => l.done && l.taskId === a.id).sort((x, y) => y.date.localeCompare(x.date));
  const addonDoneOn = (a: Task, d: string) => addonLogs(a).some((l) => l.date === d);
  const baseDoneOn = periodLogs.some((l) => l.date === date);
  const picked = addons.filter((a) => withAddon.has(a.id) && !addonDoneOn(a, date));
  const onlyAddons = baseDoneOn && picked.length > 0;
  const extraLabel = picked.map(addonBadge).join(' + ');
  return (
    <Sheet onClose={onClose}>
      <h3>
        {site?.name} – {task.name}
      </h3>
      <p className="muted small">
        {freqLabel(task.frequency)}
        {status && <> · tehty {status.done}/{status.required} tällä {task.frequency.type === 'weekly' ? 'viikolla' : 'kuulla'}</>}
      </p>
      {periodLogs.length > 0 && (
        <div className="card">
          {periodLogs.map((l) => (
            <div key={l.id} className="spread" style={{ padding: '4px 0' }}>
              <span>✓ {formatDateFi(l.date)}</span>
              <button
                className="btn ghost sm"
                onClick={() => {
                  if (confirm('Poistetaanko merkintä?')) A.deleteLog(l.id).then(() => toast('Merkintä poistettu'));
                }}
              >
                Poista
              </button>
            </div>
          ))}
        </div>
      )}
      {markable.length > 0 && (
        <>
          <label>Merkitse tehdyksi päivälle</label>
          <div className="chips" style={{ marginBottom: 12 }}>
            {markable.map((d) => (
              <button key={d} className={`chip ${d === date ? 'on' : ''}`} onClick={() => setDate(d)}>
                {formatDateFi(d)}
              </button>
            ))}
          </div>
          {addons.map((a) => {
            const last = addonLogs(a)[0];
            const already = addonDoneOn(a, date);
            const on = already || withAddon.has(a.id);
            return (
              <div key={a.id} className={`addon wide ${on ? 'done' : ''}`}>
                <button
                  className="addon-main"
                  disabled={already}
                  onClick={() => {
                    const next = new Set(withAddon);
                    if (next.has(a.id)) next.delete(a.id);
                    else next.add(a.id);
                    setWithAddon(next);
                  }}
                >
                  <span className="addon-box">{on ? '✓' : ''}</span>
                  <span className="grow">
                    {isPlus(a) ? (
                      <>
                        + {a.name.replace(/\s*\(plus\)$/, '')} <b>plus</b> samalla
                      </>
                    ) : (
                      <>+ {a.name} samalla</>
                    )}
                    <span className="small muted" style={{ display: 'block' }}>
                      {already ? `merkitty ${formatDateFi(date)}` : last ? `edellinen ${formatDateFi(last.date)}` : 'ei vielä tehty'}
                    </span>
                  </span>
                </button>
                {already && (
                  <button
                    className="btn ghost sm"
                    onClick={() => {
                      const l = addonLogs(a).find((x) => x.date === date);
                      if (l && confirm(`Poistetaanko merkintä: ${a.name}?`)) A.deleteLog(l.id).then(() => toast(`${addonBadge(a)}: merkintä poistettu`));
                    }}
                  >
                    Poista
                  </button>
                )}
              </div>
            );
          })}
          <button
            className="btn primary big"
            onClick={async () => {
              await A.quickMark(date, task);
              for (const a of picked) await A.quickMark(date, a);
              track('week.mark');
              const what = onlyAddons ? extraLabel : task.name + (picked.length ? ` + ${extraLabel}` : '');
              toast(`✓ ${what} merkitty tehdyksi (${formatDateFi(date)})`, 'ok');
              onClose();
            }}
          >
            {onlyAddons ? `✓ Merkitse ${extraLabel} tehdyksi` : picked.length ? `✓ Merkitse tehdyksi + ${extraLabel}` : '✓ Merkitse tehdyksi'}
          </button>
        </>
      )}
      <button className="btn ghost big" style={{ marginTop: 8 }} onClick={onClose}>
        Sulje
      </button>
    </Sheet>
  );
}
