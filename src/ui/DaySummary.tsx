import { useMemo } from 'react';
import { formatClock, formatDateFi, formatMinutes } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { PARTS, PART_LABEL } from '../scheduler/dayBreakdown';
import { SITE_DELTA_NEUTRAL_MIN, type SiteSummary, daySummary } from '../scheduler/daySummary';
import type { PlanItem } from '../scheduler/planDay';
import { Sheet } from './Sheet';

/** Päivän yhteenveto, joka aukeaa päivän päättyessä: päiväjana, ylityö, kohteet ja siirretyt työt. */
export function DaySummarySheet({ snap, date, deferred, onClose }: { snap: Snapshot; date: string; deferred: PlanItem[]; onClose: () => void }) {
  const s = useMemo(() => daySummary(snap, date), [snap, date]);
  if (!s) return null;
  const { breakdown: bd } = s;
  const len = bd.end - bd.start;
  const pos = (ms: number) => ((ms - bd.start) / len) * 100;
  const total = PARTS.reduce((sum, p) => sum + bd.totals[p], 0);
  const over = Math.round(s.overtimeMin);
  const bank = s.bankMin;
  const title = formatDateFi(date);

  // Tasatunnit janan alle, ei aivan päiden viereen
  const hours: number[] = [];
  for (let t = new Date(bd.start).setMinutes(60, 0, 0); t < bd.end; t += 3_600_000) {
    if (t - bd.start >= 15 * 60_000 && bd.end - t >= 15 * 60_000) hours.push(t);
  }

  return (
    <Sheet onClose={onClose}>
      <div className="day-summary">
        <div className="muted small">
          {title.charAt(0).toUpperCase() + title.slice(1)} · {formatClock(bd.start)}–{formatClock(bd.end)}
        </div>
        <h1 className="ds-title">Päivä valmis · {fmtH(s.workedMin)} h</h1>

        <div className="card">
          <div className="ds-ends small">
            <span className="muted">{formatClock(bd.start)}</span>
            <b className={over > 0 ? 'tight' : undefined}>{formatClock(bd.end)}</b>
          </div>
          <div className="ds-track" role="img" aria-label={`Päiväjana ${formatClock(bd.start)}–${formatClock(bd.end)}`}>
            {bd.slices.map((sl, i) => (
              <span key={i} className={`part-${sl.part}`} style={{ left: `${pos(sl.start)}%`, width: `${pos(sl.end) - pos(sl.start)}%` }} />
            ))}
            {over > 0 && s.normalEnd < bd.end && <span className="ds-over" style={{ left: `${pos(s.normalEnd)}%` }} />}
          </div>
          <div className="ds-hours">
            {hours.map((t) => (
              <span key={t} style={{ left: `${pos(t)}%` }}>
                {new Date(t).getHours()}
              </span>
            ))}
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            {over >= 1 ? (
              <span className="tight">+{formatMinutes(over)} yli työajan (keltainen alue).</span>
            ) : over <= -1 ? (
              <span className="muted">Päivä oli {formatMinutes(-over)} normaalia lyhyempi.</span>
            ) : (
              <span className="muted">Normaalin mittainen päivä.</span>
            )}
            {s.bankAffectsTomorrow && Math.abs(bank) >= 1 && (
              <span className="muted">
                {' '}
                Viikon pankki {bank > 0 ? '+' : '−'}
                {fmtH(Math.abs(bank))} h, joten huomenna päivä on {formatMinutes(Math.abs(bank))} {bank > 0 ? 'lyhyempi' : 'pidempi'}.
              </span>
            )}
          </p>
        </div>

        <div className="ds-parts">
          {PARTS.map((p) => (
            <div className="part-row" key={p}>
              <span className={`swatch part-${p}`} />
              <span className="name">{PART_LABEL[p]}</span>
              <b>{fmtH(bd.totals[p])} h</b>
              <span className="pct">{total > 0 ? Math.round((bd.totals[p] / total) * 100) : 0} %</span>
            </div>
          ))}
        </div>

        {s.sites.length > 0 && (
          <>
            <h3>
              Kohteet · {s.doneCount} {s.doneCount === 1 ? 'työ' : 'työtä'} tehty
            </h3>
            <div className="card ds-sites">
              {s.sites.map((x) => (
                <SiteRow key={x.siteId} snap={snap} site={x} />
              ))}
              <p className="muted small" style={{ margin: '8px 0 0' }}>
                Arvio = töiden tavallinen kesto ja kohteen tavallinen muu aika aiempien päivien kellotuksista.
              </p>
            </div>
          </>
        )}

        {deferred.length > 0 && (
          <>
            <h3>Siirtyi myöhemmäksi ({deferred.length})</h3>
            <div className="card small">
              {deferred.map((i) => (
                <div key={i.key}>
                  {siteName(snap, i.siteId)} – {i.name}
                  {i.status && i.status.remainingWorkDays <= 1 && <span className="muted"> (jää tältä {i.status.task.frequency.type === 'weekly' ? 'viikolta' : 'kuulta'})</span>}
                </div>
              ))}
            </div>
          </>
        )}

        <button className="btn primary big" onClick={onClose}>
          ✓ Kuittaa
        </button>
      </div>
    </Sheet>
  );
}

function SiteRow({ snap, site }: { snap: Snapshot; site: SiteSummary }) {
  const d = site.actualMin !== undefined && site.expectedMin !== undefined ? Math.round(site.actualMin - site.expectedMin) : undefined;
  return (
    <div className="ds-site">
      <div className="grow">
        <b>{siteName(snap, site.siteId)}</b>
        {site.tasks.length > 0 && <div className="muted small">{site.tasks.join(' · ')}</div>}
      </div>
      <div className="ds-site-time">
        {site.actualMin !== undefined ? <b>{formatMinutes(site.actualMin)}</b> : <span className="muted small">ei käyntiä</span>}
        {d !== undefined &&
          (Math.abs(d) < SITE_DELTA_NEUTRAL_MIN ? (
            <span className="muted small">≈ arvio</span>
          ) : d > 0 ? (
            <span className="ds-delta up small" aria-label={`${d} min yli arvion`}>
              ▲ +{formatMinutes(d)}
            </span>
          ) : (
            <span className="ds-delta down small" aria-label={`${-d} min alle arvion`}>
              ▼ −{formatMinutes(-d)}
            </span>
          ))}
      </div>
    </div>
  );
}

function siteName(snap: Snapshot, id: string | null) {
  return id ? snap.sites.find((s) => s.id === id)?.name ?? '?' : 'Muut';
}

function fmtH(min: number) {
  const r = Math.max(0, Math.round(min));
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}
