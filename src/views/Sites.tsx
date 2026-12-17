import { useEffect, useState } from 'react';
import { db } from '../db/db';
import { track } from '../db/usage';
import { type Site, type Task, type Weekday, WORKDAYS, uid } from '../db/schema';
import { WEEKDAY_SHORT, toISODate } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { type Estimator, buildEstimator } from '../scheduler/estimates';
import { groupSiteTasks, siteLoad } from '../scheduler/siteLoad';
import { daysLabel, freqLabel } from '../ui/format';
import { Sheet } from '../ui/Sheet';

/** Avattu kohde luetaan osoitteesta (#sites/<id>), jotta puhelimen takaisin-ele toimii. */
function siteFromHash(): string | null {
  const [tab, id] = location.hash.slice(1).split('/');
  return tab === 'sites' && id ? decodeURIComponent(id) : null;
}

export function SitesView({ snap }: { snap: Snapshot }) {
  const [openId, setOpenId] = useState<string | null>(siteFromHash);
  const [editSite, setEditSite] = useState<Site | null>(null);
  const [editTask, setEditTask] = useState<Task | null>(null);
  const [sorting, setSorting] = useState(false);
  const est = buildEstimator(snap);

  useEffect(() => {
    const onPop = () => setOpenId(siteFromHash());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [openId]);

  const open = (id: string) => {
    history.pushState({ siteOpen: id }, '', `#sites/${encodeURIComponent(id)}`);
    setOpenId(id);
    track('sites.open');
  };
  const back = () => {
    // Jos kohde avattiin listasta, palataan historiassa; muuten (esim. sivun uudelleenlataus) vain vaihdetaan osoite
    if (history.state?.siteOpen) history.back();
    else {
      history.replaceState(null, '', '#sites');
      setOpenId(null);
    }
  };

  const newSite = (): Site => ({ id: uid(), name: '', order: (snap.sites.at(-1)?.order ?? 0) + 1 });
  const newTask = (siteId: string): Task => ({
    id: uid(),
    siteId,
    name: '',
    frequency: { type: 'weekly', times: 1 },
    preferredDays: [],
    allowedDays: [...WORKDAYS],
    holidayPolicy: 'reschedule',
    estimateMin: 15,
    active: true,
    order: snap.tasks.filter((t) => t.siteId === siteId).length,
  });

  const site = openId ? snap.sites.find((s) => s.id === openId) : undefined;
  const loads = new Map(
    snap.sites.map((s) => [
      s.id,
      siteLoad(
        snap.tasks.filter((t) => t.siteId === s.id),
        (id) => est.typical(id),
      ),
    ]),
  );
  const totalWeekly = [...loads.values()].reduce((a, l) => a + l.weeklyMin, 0);
  const forms = (
    <>
      {editSite && <SiteForm site={editSite} snap={snap} onClose={() => setEditSite(null)} onDeleted={back} />}
      {editTask && <TaskForm task={editTask} snap={snap} onClose={() => setEditTask(null)} />}
    </>
  );

  if (site) {
    const tasks = snap.tasks.filter((t) => t.siteId === site.id);
    const load = loads.get(site.id)!;
    const { weekly, monthly } = groupSiteTasks(tasks);
    const row = (t: Task) => <TaskRow key={t.id} task={t} snap={snap} est={est} onClick={() => setEditTask(t)} />;
    const addonRow = (t: Task) => <TaskRow key={t.id} task={t} snap={snap} est={est} addon onClick={() => setEditTask(t)} />;
    return (
      <>
        <div className="spread site-head">
          <button className="btn ghost sm back-btn" onClick={back}>
            ‹ Kohteet
          </button>
          <button className="btn ghost sm" onClick={() => setEditSite(site)}>
            Muokkaa kohdetta
          </button>
        </div>
        <h1>{site.name}</h1>
        {(site.address || site.notes) && <p className="muted small site-notes">{[site.address, site.notes].filter(Boolean).join(' · ')}</p>}
        <div className="site-stats">
          <div>
            <b>~{shortMin(load.weeklyMin)}</b>
            <span>viikossa</span>
          </div>
          <div>
            <b>~{shortMin(load.monthlyMin)}</b>
            <span>kuukaudessa</span>
          </div>
          <div>
            <VisitDays days={load.visitDays} />
            <span>käynnit</span>
          </div>
        </div>
        {weekly.length > 0 && (
          <>
            <h2>Viikkotyöt</h2>
            <div className="card site-tasks">
              {weekly.map((g) => [row(g.task), ...g.addons.map(addonRow)])}
            </div>
          </>
        )}
        {monthly.length > 0 && (
          <>
            <h2>Kuukausityöt</h2>
            <div className="card site-tasks">
              {monthly.map((g) => [row(g.task), ...g.addons.map(addonRow)])}
            </div>
          </>
        )}
        <button className="btn big" onClick={() => setEditTask(newTask(site.id))}>
          + Lisää työ
        </button>
        {forms}
      </>
    );
  }

  return (
    <>
      <div className="spread">
        <div className="grow">
          <div className="muted small">
            {snap.sites.length} kohdetta · ~{shortMin(totalWeekly)} viikkotöitä
          </div>
          <h1 style={{ marginTop: 0 }}>Kohteet</h1>
        </div>
        <button className={`btn sm ${sorting ? 'primary' : 'ghost'}`} onClick={() => setSorting(!sorting)}>
          {sorting ? 'Valmis' : 'Järjestä'}
        </button>
      </div>
      {sorting && <p className="muted small">Listan järjestys. Päivän reitti järjestetään kävelymatkan mukaan; tämä ratkaisee vain tasatilanteet.</p>}
      <div className="card site-list">
        {snap.sites.map((s, idx) => {
          const load = loads.get(s.id)!;
          const info = (
            <div className="grow">
              <div className="site-name-row">
                <span className="site-name">{s.name}</span>
                {s.lunchSpot && <span className="site-tag">lounas</span>}
              </div>
              <div className="small muted site-load">
                {load.taskCount} {load.taskCount === 1 ? 'työ' : 'työtä'} · ~{shortMin(load.weeklyMin)}/vk
                {load.monthlyMin > 0 && <> + {shortMin(load.monthlyMin)}/kk</>}
              </div>
            </div>
          );
          return sorting ? (
            <div key={s.id} className="site-row">
              {info}
              <button className="btn ghost sm" disabled={idx === 0} onClick={() => swapOrder(snap.sites, idx, idx - 1)} aria-label={`Siirrä ${s.name} ylös`}>
                ↑
              </button>
              <button className="btn ghost sm" disabled={idx === snap.sites.length - 1} onClick={() => swapOrder(snap.sites, idx, idx + 1)} aria-label={`Siirrä ${s.name} alas`}>
                ↓
              </button>
            </div>
          ) : (
            <button key={s.id} className="site-row" onClick={() => open(s.id)}>
              {info}
              <VisitDays days={load.visitDays} />
              <span className="muted" aria-hidden>
                ›
              </span>
            </button>
          );
        })}
      </div>
      <button className="btn big" onClick={() => setEditSite(newSite())}>
        + Lisää kohde
      </button>
      {forms}
    </>
  );
}

/** Lyhyt kesto: 45 min, 2 h, 3 h 15 */
function shortMin(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const r = m % 60;
  return r === 0 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 60)} h ${String(r).padStart(2, '0')}`;
}

function VisitDays({ days }: { days: Weekday[] }) {
  return (
    <span className="visit-days" aria-label={`Käyntipäivät: ${days.map((d) => WEEKDAY_SHORT[d]).join(', ') || 'ei vakiopäiviä'}`}>
      {WORKDAYS.map((d) => (
        <span key={d} className={days.includes(d) ? 'on' : ''} aria-hidden>
          {WEEKDAY_SHORT[d]}
        </span>
      ))}
    </span>
  );
}

function TaskRow({ task: t, snap, est, addon, onClick }: { task: Task; snap: Snapshot; est: Estimator; addon?: boolean; onClick: () => void }) {
  const samples = est.samples(t.id).length;
  return (
    <button className={`week-task${addon ? ' site-addon' : ''}`} onClick={onClick} style={{ opacity: t.active ? 1 : 0.5 }}>
      <div className="grow">
        <div>
          {addon && '+ '}
          {t.name}
        </div>
        <div className="small muted">
          {freqLabel(t.frequency)}
          {t.preferredDays.length > 0 && <> · {daysLabel(t.preferredDays)}</>}
          {t.linkedTaskId && !addon && <> · 🔗 {snap.tasks.find((x) => x.id === t.linkedTaskId)?.name}</>}
          {!t.active && <> · ei käytössä</>}
        </div>
      </div>
      <span className="small muted" style={{ textAlign: 'right' }}>
        ~{Math.round(est.typical(t.id))} min
        <br />
        {samples > 0 ? `${samples} mittausta` : 'arvio'}
      </span>
    </button>
  );
}

async function swapOrder(sites: Site[], a: number, b: number) {
  const sa = sites[a];
  const sb = sites[b];
  await db.transaction('rw', db.sites, async () => {
    await db.sites.update(sa.id, { order: sb.order });
    await db.sites.update(sb.id, { order: sa.order });
  });
}

function SiteForm({ site, snap, onClose, onDeleted }: { site: Site; snap: Snapshot; onClose: () => void; onDeleted: () => void }) {
  const [s, setS] = useState(site);
  const exists = snap.sites.some((x) => x.id === site.id);
  const [coords, setCoords] = useState(site.lat !== undefined && site.lon !== undefined ? `${site.lat}, ${site.lon}` : '');
  const parsed = parseCoords(coords);
  return (
    <Sheet onClose={onClose}>
      <h3>{exists ? 'Muokkaa kohdetta' : 'Uusi kohde'}</h3>
      <label>Nimi</label>
      <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} autoFocus />
      <label>Osoite (valinnainen)</label>
      <input value={s.address ?? ''} onChange={(e) => setS({ ...s, address: e.target.value || undefined })} />
      <label>Sijainti kartalla (leveys, pituus)</label>
      <input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="esim. 61.4976, 23.7991" inputMode="decimal" />
      {parsed === null && <div className="small" style={{ color: 'var(--bad)' }}>Anna muodossa 61.4976, 23.7991</div>}
      <label>Muistiinpanot (näkyvät käynnin aikana)</label>
      <input value={s.notes ?? ''} onChange={(e) => setS({ ...s, notes: e.target.value || undefined })} />
      <label className="row" style={{ color: 'var(--text)' }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={!!s.lunchSpot} onChange={(e) => setS({ ...s, lunchSpot: e.target.checked || undefined })} />
        Lounaspaikka (mikro): tauko suunnitellaan tänne
      </label>
      <label>Kuukausityöt ilmoitetaan WhatsAppiin osoitteella (tyhjä = ei ilmoiteta)</label>
      <input value={s.reportAs ?? ''} onChange={(e) => setS({ ...s, reportAs: e.target.value || undefined })} placeholder="esim. Valssikatu 2 (talot yhdessä)" />
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button
          className="btn primary"
          disabled={!s.name.trim() || parsed === null}
          onClick={async () => {
            await db.sites.put({ ...s, name: s.name.trim(), reportAs: s.reportAs?.trim() || undefined, lat: parsed?.[0], lon: parsed?.[1] });
            track('sites.edit');
            onClose();
          }}
        >
          Tallenna
        </button>
        {exists && (
          <button
            className="btn danger"
            onClick={async () => {
              if (!confirm(`Poistetaanko ${site.name} ja sen työt? Kirjaukset säilyvät tilastoissa.`)) return;
              await db.transaction('rw', db.sites, db.tasks, async () => {
                await db.tasks.where('siteId').equals(site.id).delete();
                await db.sites.delete(site.id);
              });
              onClose();
              onDeleted();
            }}
          >
            Poista
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** "61.4976, 23.7991" → [lat, lon]; tyhjä → undefined; virheellinen → null */
export function parseCoords(text: string): [number, number] | undefined | null {
  if (!text.trim()) return undefined;
  const m = text.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.'));
  const lon = Number(m[2].replace(',', '.'));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

const MONTH_SHORT = ['tammi', 'helmi', 'maalis', 'huhti', 'touko', 'kesä', 'heinä', 'elo', 'syys', 'loka', 'marras', 'joulu'];

function DayPicker({ value, onChange }: { value: Weekday[]; onChange: (v: Weekday[]) => void }) {
  return (
    <div className="chips">
      {WORKDAYS.map((d) => (
        <button
          key={d}
          className={`chip ${value.includes(d) ? 'on' : ''}`}
          onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : ([...value, d].sort() as Weekday[]))}
        >
          {WEEKDAY_SHORT[d]}
        </button>
      ))}
    </div>
  );
}

function TaskForm({ task, snap, onClose }: { task: Task; snap: Snapshot; onClose: () => void }) {
  const [t, setT] = useState(task);
  const exists = snap.tasks.some((x) => x.id === task.id);
  const f = t.frequency;
  const linkable = snap.tasks.filter((x) => x.siteId === t.siteId && x.id !== t.id && x.frequency.type === 'weekly');
  const freqValue =
    f.type === 'weekly' ? (f.everyWeeks && f.everyWeeks > 1 ? `b${f.everyWeeks}` : `w${f.times}`) : f.type === 'interval' ? `i${f.days}` : `m${f.everyMonths}`;

  return (
    <Sheet onClose={onClose}>
      <h3>{exists ? 'Muokkaa työtä' : 'Uusi työ'}</h3>
      <label>Nimi</label>
      <input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} />
      <label>Tiheys</label>
      <select
        value={freqValue}
        onChange={(e) => {
          const v = e.target.value;
          const n = Number(v.slice(1));
          const frequency: Task['frequency'] =
            v[0] === 'w'
              ? { type: 'weekly', times: n }
              : v[0] === 'b'
                ? { type: 'weekly', times: 1, everyWeeks: n, anchorDate: toISODate(new Date()) }
                : v[0] === 'i'
                  ? { type: 'interval', days: n }
                  : { type: 'monthly', everyMonths: n, anchorMonth: 1 };
          const weekly = frequency.type === 'weekly';
          setT({ ...t, frequency, holidayPolicy: v[0] === 'w' && n >= 2 ? 'skip' : 'reschedule', linkedTaskId: weekly ? undefined : t.linkedTaskId });
        }}
      >
        {[5, 4, 3, 2, 1].map((n) => (
          <option key={n} value={`w${n}`}>
            {n}x/viikko
          </option>
        ))}
        <option value="b2">joka 2. viikko</option>
        <option value="b3">joka 3. viikko</option>
        <option value="b4">joka 4. viikko</option>
        <option value="i30">30 pv edellisestä (esim. plus)</option>
        <option value="i14">14 pv edellisestä</option>
        <option value="i60">60 pv edellisestä</option>
        <option value="m1">1x/kuukausi</option>
        <option value="m2">joka 2. kuukausi</option>
        <option value="m3">joka 3. kuukausi</option>
        <option value="m6">joka 6. kuukausi</option>
        <option value="m12">kerran vuodessa</option>
      </select>
      {f.type === 'weekly' && f.everyWeeks && f.everyWeeks > 1 && (
        <>
          <label>Jokin käyntiviikon päivä (esim. edellinen käynti)</label>
          <input type="date" value={f.anchorDate ?? ''} onChange={(e) => setT({ ...t, frequency: { ...f, anchorDate: e.target.value } })} />
        </>
      )}
      {f.type === 'monthly' && f.everyMonths > 1 && (
        <>
          <label>Tehdään kuukausina</label>
          <select value={f.anchorMonth ?? 1} onChange={(e) => setT({ ...t, frequency: { ...f, anchorMonth: Number(e.target.value) } })}>
            {Array.from({ length: f.everyMonths }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {Array.from({ length: 12 / f.everyMonths }, (_, k) => MONTH_SHORT[m - 1 + k * f.everyMonths]).join(', ')}
              </option>
            ))}
          </select>
        </>
      )}
      <label>Tavalliset päivät</label>
      <DayPicker value={t.preferredDays} onChange={(v) => setT({ ...t, preferredDays: v })} />
      <label>Päivät, joille voi siirtää</label>
      <DayPicker value={t.allowedDays} onChange={(v) => setT({ ...t, allowedDays: v })} />
      {f.type !== 'weekly' && (
        <>
          <label>{f.type === 'interval' ? 'Lisätäppä tehtävään (näkyy sen yhteydessä)' : 'Tehdään samana päivänä kuin'}</label>
          <select value={t.linkedTaskId ?? ''} onChange={(e) => setT({ ...t, linkedTaskId: e.target.value || undefined })}>
            <option value="">– ei linkitystä –</option>
            {linkable.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <label className="row" style={{ color: 'var(--text)' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!t.soft} onChange={(e) => setT({ ...t, soft: e.target.checked || undefined })} />
            Joustava: noin kerran jaksossa, ei pakollinen kuun lopussa
          </label>
        </>
      )}
      {f.type === 'weekly' && (
        <>
          <label>Arkipyhänä</label>
          <select value={t.holidayPolicy} onChange={(e) => setT({ ...t, holidayPolicy: e.target.value as Task['holidayPolicy'] })}>
            <option value="skip">Kerta jää väliin</option>
            <option value="reschedule">Tehdään toisena päivänä</option>
          </select>
        </>
      )}
      <label>Aloitusikkuna (valinnainen) – sijoitetaan päivän alkuun</label>
      <div className="row">
        <input
          type="time"
          value={t.timeWindow?.start ?? ''}
          onChange={(e) => setT({ ...t, timeWindow: e.target.value ? { start: e.target.value, end: t.timeWindow?.end ?? e.target.value } : undefined })}
        />
        <span>–</span>
        <input
          type="time"
          value={t.timeWindow?.end ?? ''}
          disabled={!t.timeWindow}
          onChange={(e) => t.timeWindow && setT({ ...t, timeWindow: { ...t.timeWindow, end: e.target.value || t.timeWindow.start } })}
        />
      </div>
      <label className="row" style={{ color: 'var(--text)' }}>
        <input
          type="checkbox"
          style={{ width: 'auto' }}
          checked={t.substituteCovers !== false}
          onChange={(e) => setT({ ...t, substituteCovers: e.target.checked ? undefined : false })}
        />
        Loma/sairaspäivänä tuuraaja hoitaa (muuten kerta siirtyy)
      </label>
      <label>Muistiinpano (valinnainen)</label>
      <input value={t.notes ?? ''} onChange={(e) => setT({ ...t, notes: e.target.value || undefined })} placeholder="esim. sisältää aulan nihkeäpyyhinnän" />
      <label>Kestoarvio (min) – käytetään, kunnes kellotuksia on kertynyt</label>
      <input type="number" inputMode="numeric" min={1} value={t.estimateMin} onChange={(e) => setT({ ...t, estimateMin: Number(e.target.value) || 1 })} />
      <label className="row" style={{ color: 'var(--text)' }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={t.active} onChange={(e) => setT({ ...t, active: e.target.checked })} />
        Käytössä
      </label>
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button
          className="btn primary"
          disabled={!t.name.trim()}
          onClick={async () => {
            await db.tasks.put({ ...t, name: t.name.trim() });
            track('sites.edit');
            onClose();
          }}
        >
          Tallenna
        </button>
        {exists && (
          <button
            className="btn danger"
            onClick={async () => {
              if (!confirm(`Poistetaanko työ ${task.name}? Voit myös vain ottaa sen pois käytöstä.`)) return;
              await db.tasks.delete(task.id);
              onClose();
            }}
          >
            Poista
          </button>
        )}
      </div>
    </Sheet>
  );
}
