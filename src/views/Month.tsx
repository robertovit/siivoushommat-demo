import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import type { Task } from '../db/schema';
import { formatDateFi, parseISODate, toISODate } from '../lib/dates';
import { isActiveMonth, nextActiveMonth, type Snapshot } from '../scheduler/context';
import { openOrders, orderSendDay, sentThisMonth } from '../scheduler/orders';
import { type AddressReport, monthReports } from '../scheduler/reports';
import { OrdersSheet } from '../ui/Orders';
import { freqLabel } from '../ui/format';
import { ReportRow } from '../ui/Reports';
import { toast } from '../ui/toast';

const MONTH_NAMES = ['Tammikuu', 'Helmikuu', 'Maaliskuu', 'Huhtikuu', 'Toukokuu', 'Kesäkuu', 'Heinäkuu', 'Elokuu', 'Syyskuu', 'Lokakuu', 'Marraskuu', 'Joulukuu'];
const MONTHS_IN = ['tammikuussa', 'helmikuussa', 'maaliskuussa', 'huhtikuussa', 'toukokuussa', 'kesäkuussa', 'heinäkuussa', 'elokuussa', 'syyskuussa', 'lokakuussa', 'marraskuussa', 'joulukuussa'];

function shiftMonth(first: string, n: number): string {
  const d = parseISODate(first);
  return toISODate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

function monthEnd(first: string): string {
  const d = parseISODate(first);
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Sarake samanlaisille kuukausitöille eri kohteissa, esim. "Irtaimistovarastojen siivous" → Varastot. */
export function kindKey(name: string): string {
  return name.toLowerCase().replace(/\s+siivous$/, '').trim();
}

const KIND_LABELS: [RegExp, string][] = [
  [/irtaimisto/, 'Varastot'],
  [/kerho/, 'Kerho'],
  [/pesula/, 'Pesula'],
];

/** Kuukausityöiden sarakkeet yleisyysjärjestyksessä. */
export function monthKinds(tasks: Task[]): { key: string; label: string }[] {
  const count = new Map<string, number>();
  for (const t of tasks) count.set(kindKey(t.name), (count.get(kindKey(t.name)) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key]) => ({ key, label: KIND_LABELS.find(([re]) => re.test(key))?.[1] ?? key.split(' ')[0].replace(/^./, (c) => c.toUpperCase()).slice(0, 9) }));
}

/** Kuukausitöiden ruksauslista (ilman plussia, jotka ovat porras-/saunatehtävän lisätäppiä). */
export function MonthView({ snap }: { snap: Snapshot }) {
  const today = toISODate(new Date());
  const [first, setFirst] = useState(today.slice(0, 8) + '01');
  const last = monthEnd(first);
  const isFuture = first > today;
  const maxMark = last < today ? last : today;
  const [markDate, setMarkDate] = useState(maxMark);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    setMarkDate(last < today ? last : today < first ? first : today);
    setPicking(false);
  }, [first, last, today]);

  const tasks = useMemo(() => snap.tasks.filter((t) => t.active && t.frequency.type === 'monthly'), [snap]);
  const logsFor = (t: Task) => snap.logs.filter((l) => l.done && l.taskId === t.id && l.date >= first && l.date <= last).sort((a, b) => a.date.localeCompare(b.date));
  const active = tasks.filter((t) => isActiveMonth(t, first));
  const doneCount = active.filter((t) => logsFor(t).length > 0).length;

  const toggle = async (t: Task) => {
    const logs = logsFor(t);
    if (logs.length) {
      if (!confirm(`Poistetaanko merkintä: ${t.name} (tehty ${logs.map((l) => formatDateFi(l.date)).join(', ')})?`)) return;
      for (const l of logs) await A.deleteLog(l.id);
      toast(`${t.name}: merkintä poistettu`);
    } else if (!isFuture) {
      await A.quickMark(markDate, t);
      track('month.mark');
      toast(`✓ ${t.name} merkitty (${formatDateFi(markDate)})`, 'ok');
    }
  };

  const reports = isFuture ? [] : monthReports(snap, first, today);
  const reportOf = (siteId: string) => reports.find((r) => r.siteIds.includes(siteId));
  const showReports = reports.length > 0;

  // Kohteet suljettuina: silmäyksellä kaikkien kohteiden tilanne, avaamalla voi merkitä
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggleOpen = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const kinds = useMemo(() => monthKinds(tasks), [tasks]);
  const monthName = `${MONTH_NAMES[parseISODate(first).getMonth()]} ${parseISODate(first).getFullYear()}`;

  return (
    <>
      <div className="spread">
        <button className="btn ghost sm" onClick={() => setFirst(shiftMonth(first, -1))} aria-label="Edellinen kuukausi">
          ‹
        </button>
        <h1 style={{ margin: 0 }}>{monthName}</h1>
        <button className="btn ghost sm" onClick={() => setFirst(shiftMonth(first, 1))} aria-label="Seuraava kuukausi">
          ›
        </button>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div className="spread">
          <b>Kuukausityöt tehty</b>
          <span className="count">
            {doneCount}/{active.length}
          </span>
        </div>
        <div className="progress">
          <div style={{ width: `${active.length ? (doneCount / active.length) * 100 : 0}%` }} />
        </div>
        {isFuture ? (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Tulevaa kuukautta ei voi vielä merkitä.
          </p>
        ) : (
          <div className="spread" style={{ marginTop: 12, flexWrap: 'wrap' }}>
            <span className="small muted">Merkitään päivälle</span>
            <div className="chips">
              <button className="chip on">{markDate === today ? `Tänään ${formatDateFi(today)}` : formatDateFi(markDate)}</button>
              <button className="chip" onClick={() => setPicking(!picking)}>
                Valitse…
              </button>
            </div>
            {picking && (
              <input
                type="date"
                style={{ marginTop: 8 }}
                min={first}
                max={maxMark}
                value={markDate}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v >= first && v <= maxMark) {
                    setMarkDate(v);
                    setPicking(false);
                  }
                }}
              />
            )}
          </div>
        )}
      </div>

      {first.slice(0, 7) === today.slice(0, 7) && <OrdersCard snap={snap} today={today} />}

      <div className="card" style={{ '--mcols': kinds.length + (showReports ? 1 : 0) } as CSSProperties}>
        <div className="mgrid mgrid-head">
          <span className="small muted">Avaa kohde merkitäksesi</span>
          {kinds.map((k) => (
            <span key={k.key} className="mcol-label">
              {k.label}
            </span>
          ))}
          {showReports && <span className="mcol-label">Ilmoitus</span>}
        </div>
        {snap.sites.map((site) => {
          const siteTasks = tasks.filter((t) => t.siteId === site.id);
          if (!siteTasks.length) return null;
          const isOpen = open.has(site.id);
          return (
            <div key={site.id} className={`msite ${isOpen ? 'open' : ''}`}>
              <button className="mgrid mgrid-row" onClick={() => toggleOpen(site.id)} aria-expanded={isOpen}>
                <span className="msite-name">
                  <span className="chev" aria-hidden>
                    {isOpen ? '▾' : '▸'}
                  </span>
                  {site.name}
                </span>
                {kinds.map((k) => {
                  const t = siteTasks.find((x) => kindKey(x.name) === k.key);
                  if (!t) return <span key={k.key} className="mcell none" />;
                  if (!isActiveMonth(t, first)) return <span key={k.key} className="mcell off" title="ei tässä kuussa">–</span>;
                  const done = logsFor(t).length > 0;
                  return (
                    <span key={k.key} className={`mcell ${done ? 'done' : 'todo'}`} title={done ? 'tehty' : 'tekemättä'}>
                      {done ? '✓' : ''}
                    </span>
                  );
                })}
                {showReports && <ReportCell r={reportOf(site.id)} />}
              </button>
              {isOpen &&
                siteTasks.map((t) => {
                  const logs = logsFor(t);
                  const activeMonth = isActiveMonth(t, first);
                  const done = logs.length > 0;
                  return (
                    <button key={t.id} className="mrow" disabled={!activeMonth || (isFuture && !done)} onClick={() => toggle(t)}>
                      <span className={`box ${done ? 'on' : ''}`}>{done ? '✓' : ''}</span>
                      <span className="grow">
                        {t.name}
                        <span className="small muted" style={{ display: 'block' }}>
                          {!activeMonth
                            ? `ei tässä kuussa · seuraavaksi ${MONTHS_IN[nextActiveMonth(t, first) - 1]}`
                            : done
                              ? `${t.frequency.type === 'monthly' && t.frequency.everyMonths > 1 ? freqLabel(t.frequency) + ' · ' : ''}tehty ${logs.map((l) => formatDateFi(l.date)).join(', ')}`
                              : freqLabel(t.frequency)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              {isOpen && reportOf(site.id) && (
                <div className="msite-report">
                  <ReportRow r={reportOf(site.id)!} />
                </div>
              )}
            </div>
          );
        })}
        <div className="legend">
          <span className="mcell done mini">✓</span> tehty &nbsp; <span className="mcell todo mini" /> tekemättä &nbsp; – ei tässä kuussa
          {showReports && (
            <>
              <br />
              <span className="mcell report-pending mini">📤</span> ilmoitus WhatsAppiin tekemättä &nbsp; <span className="mcell reported mini">📣</span> ilmoitettu
            </>
          )}
        </div>
      </div>

    </>
  );
}

/** Osoitteen WhatsApp-ilmoituksen tila: 📣 ilmoitettu, 📤 työt tehty mutta ilmoittamatta. */
function ReportCell({ r }: { r?: AddressReport }) {
  if (r?.reportedAt) {
    return (
      <span className="mcell reported" title="Ilmoitettu WhatsAppiin">
        📣
      </span>
    );
  }
  if (r?.complete) {
    return (
      <span className="mcell report-pending" title="Työt tehty – ilmoita WhatsAppiin">
        📤
      </span>
    );
  }
  return <span className="mcell none" />;
}

/** Kuluvan kuun tilauslista: määrä ja lähetyspäivä, avaa listan. */
function OrdersCard({ snap, today }: { snap: Snapshot; today: string }) {
  const [open, setOpen] = useState(false);
  const n = openOrders(snap.orders).length;
  const sent = sentThisMonth(snap.orders, today);
  return (
    <>
      <button className="card mrow-card spread" onClick={() => setOpen(true)}>
        <span className="grow">
          <b>🛒 Tilauslista{n ? ` (${n})` : ''}</b>
          <span className="small muted" style={{ display: 'block' }}>
            {sent && !n ? `Lähetetty ${formatDateFi(toISODate(new Date(sent)))}` : `Lähetetään viimeistään ${formatDateFi(orderSendDay(snap, today))}`}
          </span>
        </span>
        <span className="muted">›</span>
      </button>
      {open && <OrdersSheet snap={snap} onClose={() => setOpen(false)} />}
    </>
  );
}
