import { useMemo, useState } from 'react';
import { formatDateFi } from '../lib/dates';
import { buildContext, type Snapshot } from '../scheduler/context';
import { taskStatus } from '../scheduler/obligations';
import { type HistoryItem, type HistoryState, historyGrid, workTypeShort } from '../scheduler/taskStats';
import { freqLabel } from '../ui/format';

const STATE_LABEL: Record<HistoryState, string> = { ok: 'ajallaan', soon: 'erääntyy pian', late: 'myöhässä', off: 'ei tämän jakson työ' };
/** Sarakeotsikot ruudukkoon: lyhyet, jotta seitsemän saraketta mahtuu puhelimeen */
const COL_LABEL: Record<string, string> = { Porrashuoneet: 'Porras', Varastot: 'Var.', Kerhohuone: 'Kerho', 'Pesula, jaksottainen': 'P.jaks.', 'Sauna plus': 'S.plus' };
const colLabel = (type: string) => {
  const s = workTypeShort(type);
  return COL_LABEL[s] ?? (s.length > 6 ? `${s.slice(0, 5)}.` : s);
};
/** Kohteen nimi lyhyemmäksi: Valssikatu 2 A-C → Teräsk. 2 A-C */
const shortSite = (name: string) => name.replace(/katu\b/, 'k.');
const ATTENTION_SHOWN = 4;

/** Tilastot > Historia: viimeksi tehty ruudukkona, huomioitavat listana ja koko lista suljettuna. */
export function HistoryStats({ snap, today }: { snap: Snapshot; today: string }) {
  const ctx = useMemo(() => buildContext(snap), [snap]);
  const grid = useMemo(() => historyGrid(snap, ctx, today), [snap, ctx, today]);
  const [showAll, setShowAll] = useState(false);
  const siteName = (id: string) => snap.sites.find((s) => s.id === id)?.name ?? '?';
  const attention = showAll ? grid.attention : grid.attention.slice(0, ATTENTION_SHOWN);

  return (
    <>
      <div className="count-tiles">
        <div className="count-tile">
          <b className="late-text">{grid.counts.late}</b>
          <span className="muted small">myöhässä</span>
        </div>
        <div className="count-tile">
          <b className="soon-text">{grid.counts.soon}</b>
          <span className="muted small">erääntyy pian</span>
        </div>
        <div className="count-tile">
          <b>{grid.counts.ok}</b>
          <span className="muted small">ajallaan</span>
        </div>
      </div>

      {grid.types.length > 0 && (
        <>
          <h2>Viimeksi tehty kohteittain</h2>
          <div className="card">
            <div className="hgrid" style={{ gridTemplateColumns: `minmax(84px, 1.4fr) repeat(${grid.types.length}, minmax(0, 1fr))` }}>
              <span />
              {grid.types.map((t) => (
                <span key={t} className="hhead muted" title={t}>
                  {colLabel(t)}
                </span>
              ))}
              {grid.rows.map(({ site, cells }) => (
                <Row key={site.id} name={site.name} cells={cells} types={grid.types} />
              ))}
            </div>
            <div className="rlegend muted" style={{ marginTop: 10 }}>
              <span>
                <span className="hsw ok" /> ajallaan
              </span>
              <span>
                <span className="hsw soon" /> erääntyy pian
              </span>
              <span>
                <span className="hsw late" /> myöhässä
              </span>
              <span>luku = päivää sitten</span>
            </div>
          </div>
        </>
      )}

      <h2>Huomioitavat</h2>
      <div className="card">
        {grid.attention.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            Kaikki ajallaan.
          </p>
        ) : (
          <>
            {attention.map((i) => (
              <div key={i.task.id} className="attn-row">
                <span className={`hsw ${i.state}`} aria-label={STATE_LABEL[i.state]} />
                <span className="grow">
                  <span>
                    {siteName(i.task.siteId)} · {i.task.name}
                  </span>
                  <span className="muted small" style={{ display: 'block' }}>
                    {i.daysSince === undefined ? 'ei vielä tehty' : i.daysSince === 0 ? 'tehty tänään' : `${i.daysSince} pv sitten`} · {freqLabel(i.task.frequency)}
                  </span>
                </span>
                <span className="muted small" style={{ textAlign: 'right' }}>
                  {attentionRight(i)}
                </span>
              </div>
            ))}
            {grid.attention.length > ATTENTION_SHOWN && (
              <button type="button" className="attn-more" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Näytä vähemmän' : `+ ${grid.attention.length - ATTENTION_SHOWN} muuta`}
              </button>
            )}
          </>
        )}
      </div>

      <AllHistory snap={snap} today={today} />
    </>
  );
}

function attentionRight(i: HistoryItem): string {
  if (i.overDays) return `${i.overDays} pv yli`;
  if (i.state === 'late') return 'myöhässä';
  if (i.task.frequency.type === 'interval') return 'pian';
  return i.remainingWorkDays === 1 ? 'viimeinen päivä' : `${i.remainingWorkDays} työpäivää jäljellä`;
}

function Row({ name, cells, types }: { name: string; cells: (HistoryItem | undefined)[]; types: string[] }) {
  return (
    <>
      <span className="hname">{shortSite(name)}</span>
      {cells.map((c, idx) =>
        c ? (
          <span key={idx} className={`hcell ${c.state}`} role="img" aria-label={`${name}, ${types[idx]}: ${c.daysSince === undefined ? 'ei vielä tehty' : `${c.daysSince} pv sitten`}, ${STATE_LABEL[c.state]}`}>
            {c.daysSince ?? '–'}
          </span>
        ) : (
          <span key={idx} className="hcell none" aria-hidden="true">
            <span />
          </span>
        ),
      )}
    </>
  );
}

/** Aiempi pitkä "Viimeksi tehty" -lista, oletuksena suljettuna */
function AllHistory({ snap, today }: { snap: Snapshot; today: string }) {
  const ctx = useMemo(() => buildContext(snap), [snap]);
  const history = snap.tasks
    .filter((t) => t.active)
    .map((t) => ({ t, st: taskStatus(t, today, ctx), site: snap.sites.find((s) => s.id === t.siteId)?.name ?? '?' }))
    .sort((a, b) => (a.st.lastDone?.date ?? '').localeCompare(b.st.lastDone?.date ?? ''));
  return (
    <details className="fold">
      <summary>
        <span className="grow">
          <b>Kaikki työt aikajärjestyksessä</b>
          <span className="muted small"> {history.length} työtä · pisimpään tekemättä ensin</span>
        </span>
        <span className="fold-open">Näytä</span>
      </summary>
      <table>
        <tbody>
          {history.map(({ t, st, site }) => (
            <tr key={t.id}>
              <td>
                {t.name}
                <div className="muted small">
                  {site} · {freqLabel(t.frequency)}
                </div>
              </td>
              <td className="num">{st.lastDone ? formatDateFi(st.lastDone.date) : <span className="muted">ei koskaan</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
