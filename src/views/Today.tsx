import { useMemo, useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import { type ExtraTask, type PauseType, type Task, type TaskLog, type Visit, addonBadge, isAddon, isPlus } from '../db/schema';
import { MIN, atTime, formatClock, formatDateFi, formatMinutes, toISODate, weekday } from '../lib/dates';
import { holidayName } from '../lib/holidays';
import { activeMs } from '../lib/pauses';
import { openWorkTime } from '../lib/worktime';
import { buildContext, type Snapshot } from '../scheduler/context';
import { isAllowedOn, taskStatus } from '../scheduler/obligations';
import { buildEstimator, segmentsMinutes } from '../scheduler/estimates';
import { type DayPlan, type PlanItem, REASON_LABEL, pauseUsedMin, planDay } from '../scheduler/planDay';
import { receiptText } from '../scheduler/receipt';
import { openOrders, orderSendDay, sentThisMonth } from '../scheduler/orders';
import { monthReports } from '../scheduler/reports';
import { OrdersSheet } from '../ui/Orders';
import { DaySummarySheet } from '../ui/DaySummary';
import { TimerSheet } from '../ui/TimerSheet';
import { freqLabel } from '../ui/format';
import { ReportRow } from '../ui/Reports';
import { formatTimer, useNow } from '../ui/hooks';
import { toast } from '../ui/toast';
import { TodayMapLayout } from './DayMap';
import { Sheet } from '../ui/Sheet';
import { dayStartBounds } from '../db/dayStart';

const STATUS_TEXT: Record<string, string> = {
  vacation: 'Lomapäivä',
  sick: 'Sairauspoissaolo',
  holiday: 'Arkipyhä',
  weekend: 'Viikonloppu',
};

/** "opittu 5 perjantaista" */
const WEEKDAY_ELATIVE_PL = ['', 'maanantaista', 'tiistaista', 'keskiviikosta', 'torstaista', 'perjantaista', 'lauantaista', 'sunnuntaista'];

const PAUSE_TEXT: Record<PauseType, string> = { break: 'Tauolla', lunch: 'Tauolla', away: 'Poissa' };

/** "Ma 7.12." */
const dayTitle = (date: string) => {
  const s = formatDateFi(date);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const siteNameOf = (snap: Snapshot, id: string) => snap.sites.find((s) => s.id === id)?.name ?? 'kohde';
const minsSince = (start: number) => Math.max(0, Math.round((Date.now() - start) / MIN));
/** Käynnin kesto minuutteina ilman taukoja (tauko ei sulje käyntiä, mutta pysäyttää sen kellon). */
const visitMins = (snap: Snapshot, v: Visit) => {
  const pauses = snap.days.find((d) => d.date === v.date)?.pauses ?? [];
  return Math.round(activeMs(v.start, v.end ?? Date.now(), pauses) / MIN);
};

/** Käynnin lopussa: mitä paperiseen kuittauslistaan kirjoitetaan (näkyy pidempään). */
function remindReceipt(snap: Snapshot, siteId: string, date: string) {
  const text = receiptText(snap, siteId, date);
  if (!text) return;
  toast(`📋 Kuittaa paperiin: ${text}`, 'info', 8000);
  track('receipt.remind');
}

/** Aloita käynti kohteessa ja kerro, jos edellinen käynti päättyi samalla. */
async function arrive(snap: Snapshot, date: string, siteId: string, via: 'visit.plan' | 'visit.suggestion' | 'visit.other') {
  const prev = snap.visits.find((v) => v.date === date && v.end === undefined);
  if (prev?.siteId === siteId) return;
  await A.startVisit(date, siteId);
  track(via);
  if (prev) {
    toast(`Lähdit kohteesta ${siteNameOf(snap, prev.siteId)} · käynti ${visitMins(snap, prev)} min`);
    remindReceipt(snap, prev.siteId, date);
  }
  toast(`📍 Saavuit kohteeseen: ${siteNameOf(snap, siteId)}`, 'ok');
}

export function TodayView({ snap }: { snap: Snapshot }) {
  const now = useNow(1000);
  const date = toISODate(new Date(now));
  // Suunnitelma lasketaan uudelleen datan muuttuessa ja minuutin välein
  const minuteNow = Math.floor(now / MIN) * MIN;
  const plan = useMemo(() => planDay(snap, date, minuteNow), [snap, date, minuteNow]);
  const day = snap.days.find((d) => d.date === date);
  const openVisit = snap.visits.find((v) => v.date === date && v.end === undefined);
  const openPause = day?.pauses.find((p) => p.end === undefined);
  const wt = snap.settings.workTimeUrl;
  // Päivän yhteenveto aukeaa Lopeta päivä -napin jälkeen ja kuitataan pois
  const [summaryOpen, setSummaryOpen] = useState(false);
  // Aloita työpäivä: "HH:MM", jos päivä alkoi jo aiemmin (esim. työaikajärjestelmään kirjattu aika); tyhjä = nyt
  const [startAt, setStartAt] = useState('');
  const [startSheetOpen, setStartSheetOpen] = useState(false);
  const withWorkTime = (fn: () => unknown) => () => {
    openWorkTime(wt);
    fn();
  };

  if (plan.status !== 'normal') {
    return (
      <>
        <header className="hero">
          <h1>{dayTitle(date)}</h1>
        </header>
        <div className="card">
          <h3>{STATUS_TEXT[plan.status]}</h3>
          {plan.status === 'holiday' && <p className="muted">{holidayName(date)}</p>}
          <p className="muted">Tälle päivälle ei suunnitella töitä.</p>
          {plan.status !== 'weekend' ? (
            <button className="btn" onClick={() => A.setDayStatus(date, 'normal')}>
              Teen silti töitä tänään
            </button>
          ) : (
            <button className="btn ghost" onClick={() => A.setDayStatus(date, 'normal')}>
              Teen poikkeuksellisesti töitä
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <TodayMapLayout snap={snap} plan={plan}>
      <header className="hero">
        <div className="spread" style={{ alignItems: 'flex-end' }}>
          <div>
            {plan.started && !plan.ended && (
              <div className="muted small">
                <button className="linklike" onClick={() => setStartSheetOpen(true)} aria-label="Muokkaa työpäivän aloitusaikaa">
                  Alkoi {formatClock(day!.start!)}
                </button>{' '}
                · päättyy {formatClock(plan.dayEnd)}
                {Math.abs(plan.bankMin) >= 1 && <> · viikon pankki {plan.bankMin > 0 ? '+' : '−'}{formatMinutes(Math.abs(plan.bankMin))}</>}
              </div>
            )}
            <h1 style={{ margin: 0 }}>{dayTitle(date)}</h1>
          </div>
          {wt && (
            <a className="btn ghost sm" href={wt} target="_blank" rel="noopener">
              Työaika ↗
            </a>
          )}
        </div>
        {plan.started && !plan.ended && (
          <div style={{ marginTop: 12 }}>
            <DayStatus plan={plan} now={now} />
          </div>
        )}
      </header>

      {!plan.started ? (
        <div className="card">
          <button
            className="btn primary big"
            onClick={withWorkTime(async () => {
              const t = Date.now();
              const at = startAt ? atTime(date, startAt) : undefined;
              const s = await A.startDay(date, t, at);
              setStartAt('');
              track('day.start');
              if (at !== undefined) track('day.startAt');
              toast(`Työpäivä alkoi klo ${formatClock(s)}${wt ? ' · työaika avattu' : ''}`, 'ok');
            })}
          >
            {startAt ? `Aloita työpäivä klo ${formatClock(atTime(date, startAt))}` : 'Aloita työpäivä'}
          </button>
          <div className="row day-start-at">
            <label htmlFor="day-start-at" className="grow">
              {startAt ? 'Aloitit jo' : 'Myöhästyitkö? Aloitusaika'}
            </label>
            <input
              id="day-start-at"
              type="time"
              value={startAt || hhmm(now)}
              max={hhmm(now)}
              onChange={(e) => {
                const v = e.target.value;
                // Tulevaisuuteen ei voi aloittaa: nykyhetki tai tyhjä tarkoittaa "nyt"
                setStartAt(v && atTime(date, v) < minuteNow ? v : '');
              }}
            />
            {startAt && (
              <button className="btn ghost sm" onClick={() => setStartAt('')}>
                Nyt
              </button>
            )}
          </div>
        </div>
      ) : plan.ended ? (
        <div className="card">
          <h3>Päivä päättyi {formatClock(day!.end!)}</h3>
          <p className="muted">
            <button className="linklike" onClick={() => setStartSheetOpen(true)} aria-label="Muokkaa työpäivän aloitusaikaa">
              Alkoi {formatClock(day!.start!)}
            </button>{' '}
            · tehty {plan.doneItems.length} työtä.
          </p>
          <div className="btn-row">
            <button className="btn primary" onClick={() => { setSummaryOpen(true); track('day.summary'); }}>
              Päivän yhteenveto
            </button>
            <button className="btn" onClick={withWorkTime(async () => { await A.startDay(date); track('day.start'); toast('Työpäivä jatkuu', 'ok'); })}>
              Jatka päivää
            </button>
          </div>
        </div>
      ) : null}

      {openPause && !plan.ended && (
        <div className="banner info spread">
          <div>
            <b>{PAUSE_TEXT[openPause.type]}</b> <span className="timer">{formatTimer(now - openPause.start)}</span>
            {openPause.type === 'away' && <div className="small">Päivän loppu siirtyy poissaolon verran.</div>}
            {openPause.type !== 'away' && (
              <div className="small">
                Taukoa käytetty {Math.round(pauseUsedMin(day!.pauses, now))} / {plan.pauseMin} min
              </div>
            )}
          </div>
          <button
            className="btn primary"
            onClick={(openPause.type === 'away' ? withWorkTime : (f: () => unknown) => f)(async () => {
              const m = minsSince(openPause.start);
              await A.endPause(date);
              toast(openPause.type === 'away' ? `Takaisin töissä · poissa ${m} min${wt ? ' · työaika avattu' : ''}` : `Takaisin töihin · tauko ${m} min`, 'ok');
            })}
          >
            Jatka työtä
          </button>
        </div>
      )}

      {plan.started && !plan.ended && !openPause && (
        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button className="btn ghost sm" onClick={async () => { await A.startPause(date, 'break'); track('pause.break'); toast('☕ Tauko alkoi – kellot pysäytetty'); }}>
            ☕ Tauko
          </button>
          <button className="btn ghost sm" onClick={withWorkTime(async () => { await A.startPause(date, 'away'); track('pause.away'); toast(`🚶 Poissa – päivän loppu siirtyy${wt ? ' · työaika avattu' : ''}`); })}>
            🚶 Poissa
          </button>
          <button
            className="btn ghost sm"
            onClick={() => {
              if (!confirm('Lopetetaanko työpäivä?')) return;
              openWorkTime(wt);
              const open = snap.visits.find((v) => v.date === date && v.end === undefined);
              A.endDay(date).then(() => {
                track('day.end');
                toast(`Työpäivä päättyi klo ${formatClock(Date.now())}`, 'ok');
                if (open) remindReceipt(snap, open.siteId, date);
                setSummaryOpen(true);
              });
            }}
          >
            Lopeta päivä
          </button>
        </div>
      )}

      {startSheetOpen && day?.start !== undefined && <DayStartSheet snap={snap} date={date} start={day.start} now={now} onClose={() => setStartSheetOpen(false)} />}

      {summaryOpen && plan.ended && <DaySummarySheet snap={snap} date={date} deferred={plan.deferred} onClose={() => setSummaryOpen(false)} />}

      <PendingReports snap={snap} date={date} />
      <OrderReminder snap={snap} date={date} />

      {openVisit && <ActiveVisit snap={snap} plan={plan} date={date} now={now} visitId={openVisit.id} />}

      {!plan.ended && plan.quickCount > 0 && <QuickBanner date={date} count={plan.quickCount} />}

      {!plan.ended && <Timeline snap={snap} plan={plan} date={date} hideSiteId={openVisit?.siteId} />}

      {!plan.ended && !openPause && <OtherSite snap={snap} date={date} currentSiteId={openVisit?.siteId} />}

      {plan.deferred.length > 0 && (
        <>
          <h2>Siirretty myöhemmäksi</h2>
          <div className="card small">
            <p className="muted" style={{ marginTop: 0 }}>
              {plan.availableMin <= 0 ? 'Työaika on täynnä, joten nämä jäävät tuleville päiville:' : 'Päivä olisi liian täysi, joten nämä siirtyvät tuleville päiville:'}
            </p>
            {plan.deferred.map((i) => (
              <div key={i.key}>
                {siteName(snap, i.siteId)} – {i.name}
                {i.status && i.status.remainingWorkDays <= 1 && <span className="muted"> (jää tältä {i.status.task.frequency.type === 'weekly' ? 'viikolta' : 'kuulta'})</span>}
              </div>
            ))}
          </div>
        </>
      )}

      {plan.suggestions.length > 0 && !plan.ended && (
        <details className="card suggestions">
          <summary>Jos aikaa jää ({plan.suggestions.length})</summary>
          <div>
            {plan.suggestions.map((i) => (
              <button
                key={i.key}
                className="linkrow"
                disabled={!i.siteId || i.siteId === openVisit?.siteId}
                onClick={() => {
                  if (!i.siteId || openPause) return;
                  if (confirm(`Aloitetaanko käynti: ${siteName(snap, i.siteId)}?`)) arrive(snap, date, i.siteId, 'visit.suggestion');
                }}
              >
                <span className="grow">
                  {siteName(snap, i.siteId)} – {i.name}
                </span>
                <span className="muted small">~{Math.round(i.estimateMin)} min</span>
              </button>
            ))}
            <p className="muted small" style={{ marginBottom: 0 }}>
              Napauta riviä aloittaaksesi käynnin kohteessa. Työ löytyy kohteen muista töistä.
            </p>
          </div>
        </details>
      )}

      <DoneToday snap={snap} date={date} />
    </TodayMapLayout>
  );
}

/** ⚡ Pikaversio-ohje: suljettavissa, pysyy suljettuna loppupäivän. */
function QuickBanner({ date, count }: { date: string; count: number }) {
  const key = `quickBannerClosed:${date}`;
  const [closed, setClosed] = useState(() => localStorage.getItem(key) === '1');
  if (closed) return null;
  return (
    <div className="banner closable">
      <button
        className="banner-close"
        aria-label="Sulje"
        onClick={() => {
          localStorage.setItem(key, '1');
          setClosed(true);
        }}
      >
        ✕
      </button>
      <b>⚡ Kaikki ei mahdu normaalisti.</b> {count} {count === 1 ? 'työ on' : 'työtä on'} lyhennetty pikaversioksi, koska ne{' '}
      {count === 1 ? 'ei voi' : 'eivät voi'} siirtyä myöhemmäksi. Tee vaikka nopeasti, ettei mikään jää kokonaan tekemättä.
    </div>
  );
}

/** Kuun viimeisenä työpäivänä: tilauslista lähetetään tänään. */
function OrderReminder({ snap, date }: { snap: Snapshot; date: string }) {
  const [open, setOpen] = useState(false);
  if (date !== orderSendDay(snap, date) || sentThisMonth(snap.orders, date)) return open ? <OrdersSheet snap={snap} onClose={() => setOpen(false)} /> : null;
  const n = openOrders(snap.orders).length;
  return (
    <div className="card banner info spread">
      <div className="grow">
        <b>🛒 Tilauslista lähetetään tänään</b>
        <div className="small">{n ? `${n} ${n === 1 ? 'tilaus' : 'tilausta'} kirjattu. Tarkista päivän aikana, puuttuuko jotain.` : 'Ei vielä tilauksia. Tarkista päivän aikana, tarvitaanko jotain.'}</div>
      </div>
      <button className="btn sm" onClick={() => setOpen(true)}>
        Avaa
      </button>
      {open && <OrdersSheet snap={snap} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Muistutus: osoitteen kuukausityöt tehty, ilmoitus WhatsAppiin puuttuu. */
function PendingReports({ snap, date }: { snap: Snapshot; date: string }) {
  const pending = monthReports(snap, date, date).filter((r) => r.complete && !r.reportedAt);
  if (!pending.length) return null;
  return (
    <div className="card banner info">
      <b>📣 Kuukausityöt valmiit – ilmoita ryhmään</b>
      {pending.map((r) => (
        <ReportRow key={r.address} r={r} />
      ))}
    </div>
  );
}

/** Käynnin aloitus mihin tahansa kohteeseen suunnitelmasta riippumatta. */
function OtherSite({ snap, date, currentSiteId }: { snap: Snapshot; date: string; currentSiteId?: string }) {
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState('');
  if (!open)
    return (
      <button className="btn ghost" style={{ width: '100%', marginBottom: 12 }} onClick={() => setOpen(true)}>
        📍 Muu kohde…
      </button>
    );
  const close = () => {
    setOpen(false);
    setSiteId('');
  };
  return (
    <div className="card">
      <div className="spread" style={{ marginBottom: 8 }}>
        <b>Aloita käynti kohteessa</b>
        <button className="btn ghost sm" onClick={close}>
          Peruuta
        </button>
      </div>
      {/* Pudotusvalikko pitää paneelin matalana, vaikka kohteita on paljon. */}
      <div className="row" style={{ gap: 8 }}>
        <select aria-label="Kohde" value={siteId} onChange={(e) => setSiteId(e.target.value)} style={{ flex: 1, minWidth: 0 }}>
          <option value="">Valitse kohde…</option>
          {snap.sites
            .filter((s) => s.id !== currentSiteId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
        <button
          className="btn primary"
          disabled={!siteId}
          onClick={async () => {
            const id = siteId;
            close();
            await arrive(snap, date, id, 'visit.other');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          Aloita
        </button>
      </div>
    </div>
  );
}

function siteName(snap: Snapshot, id: string | null) {
  return id ? snap.sites.find((s) => s.id === id)?.name ?? '?' : 'Muut';
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Jo aloitetun työpäivän alun korjaus kellonaikana (vähintään työaikajärjestelmään kirjattu aloitus). */
function DayStartSheet({ snap, date, start, now, onClose }: { snap: Snapshot; date: string; start: number; now: number; onClose: () => void }) {
  const [value, setValue] = useState(hhmm(start));
  const day = snap.days.find((d) => d.date === date);
  const { max } = dayStartBounds({ day, visits: snap.visits, logs: snap.logs, extras: snap.extras }, date, now);
  const wanted = value ? atTime(date, value) : start;
  const tooLate = wanted > max;
  return (
    <Sheet onClose={onClose}>
      <div className="spread">
        <h3 style={{ margin: 0 }}>Työpäivän alku</h3>
        <button className="btn ghost sm" aria-label="Sulje" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="muted small">Aseta sama aika kuin työaikajärjestelmään. Päivän loppu ja työaikapankki lasketaan tästä.</p>
      <input type="time" value={value} max={hhmm(max)} onChange={(e) => setValue(e.target.value)} aria-label="Aloitusaika" />
      <p className={`small ${tooLate ? '' : 'muted'}`}>
        {tooLate ? `Päivä ei voi alkaa myöhemmin kuin ensimmäinen kirjaus (${formatClock(max)}), joten aloitukseksi tulee ${formatClock(max)}.` : `Viimeistään ${formatClock(max)} (ensimmäinen kirjaus tai nyt).`}
      </p>
      <div className="btn-row">
        <button
          className="btn primary"
          disabled={!value}
          onClick={async () => {
            const s = await A.setDayStart(date, wanted);
            track('day.startEdit');
            if (s !== undefined) toast(`Työpäivän alku ${formatClock(s)}`, 'ok');
            onClose();
          }}
        >
          Tallenna
        </button>
        <button className="btn ghost" onClick={onClose}>
          Peruuta
        </button>
      </div>
    </Sheet>
  );
}

function DayStatus({ plan, now }: { plan: DayPlan; now: number }) {
  const worked = (now - plan.dayStart) / MIN;
  const slack = Math.round(plan.slackMin);
  const cls = slack >= 10 ? 'ahead' : slack >= -5 ? 'tight' : 'behind';
  const abs = Math.abs(slack);
  // Ylityö plussalla, valmiiksi ennen työajan loppua miinuksella (kuten työaikapankissa)
  const slackText = `${slack > 0 ? '−' : slack < 0 ? '+' : ''}${abs >= 60 ? `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')} h` : `${abs} min`}`;
  return (
    <div className="card">
      <div className="status-bar">
        <div>
          <div className="v">{formatMinutes(Math.max(0, worked))}</div>
          <div className="k">työaikaa kulunut</div>
        </div>
        <div>
          <div className="v">{plan.stops.length ? formatClock(plan.finishAt) : '–'}</div>
          <div className="k">arvioitu valmis</div>
        </div>
        <div>
          <div className={`v ${cls}`}>{slackText}</div>
          <div className="k">{slack >= 0 ? 'aikaa jää' : 'yli työajan'}</div>
        </div>
      </div>
    </div>
  );
}

function ActiveVisit({ snap, plan, date, now, visitId }: { snap: Snapshot; plan: DayPlan; date: string; now: number; visitId: string }) {
  const visit = snap.visits.find((v) => v.id === visitId)!;
  const dayPauses = snap.days.find((d) => d.date === date)?.pauses ?? [];
  const onPause = dayPauses.some((p) => p.end === undefined);
  const site = snap.sites.find((s) => s.id === visit.siteId);
  const stop = plan.stops.find((s) => s.siteId === visit.siteId);
  const planned = stop?.items ?? [];
  const plannedIds = new Set(planned.map((i) => i.id));
  const logs = snap.logs.filter((l) => l.date === date && l.siteId === visit.siteId);
  const doneIds = new Set(logs.filter((l) => l.done).map((l) => l.taskId));
  const allSiteTasks = snap.tasks.filter((t) => t.siteId === visit.siteId && t.active);
  const siteTasks = allSiteTasks.filter((t) => !isAddon(t));
  const ctx = buildContext(snap);
  // Lisätäpät (plussat) pohjatyönsä rivin alle
  const est = useMemo(() => buildEstimator(snap), [snap]);
  // Plus näytetään työn alla vain, kun sitä ehdotetaan tai se on tehty tänään; muut "Muut työt" -valikossa
  const addonInfos = (baseId: string): AddonInfo[] =>
    allSiteTasks
      .filter((a) => isAddon(a) && a.linkedTaskId === baseId)
      .map((a) => {
        const st = taskStatus(a, date, ctx);
        return {
          task: a,
          log: logs.find((l) => l.taskId === a.id && l.done),
          suggested: plannedIds.has(a.id),
          crowded: plannedIds.has(baseId) && !plannedIds.has(a.id) && st.remaining > 0 && isAllowedOn(a, date),
          since: isPlus(a)
            ? st.daysSince !== undefined && Number.isFinite(st.daysSince)
              ? `${st.daysSince} pv edellisestä`
              : 'ei vielä tehty'
            : !st.activePeriod
              ? 'ei tässä kuussa'
              : st.remaining > 0
                ? `tehtävä viim. ${formatDateFi(st.periodEnd)}`
                : 'tehty tässä kuussa',
          estimateMin: planned.find((i) => i.id === a.id)?.estimateMin ?? est.task(a.id, date),
        };
      });
  const shownAddon = (a: AddonInfo) => !!a.log || a.suggested;
  const addonsFor = (baseId: string) => addonInfos(baseId).filter(shownAddon);
  // Pysyvä järjestys: kuitattu rivi ei hyppää paikaltaan, ettei seuraava rivi liu'u sormen alle
  const loggedIds = new Set(logs.map((l) => l.taskId));
  const mainTasks = siteTasks.filter((t) => plannedIds.has(t.id) || doneIds.has(t.id) || loggedIds.has(t.id));
  // Muut työt: vain ne, joita on vielä tekemättä tällä jaksolla (viikolla/kuussa); jo tehdyt eivät näy
  const others = siteTasks.filter((t) => !mainTasks.includes(t) && taskStatus(t, date, ctx).remaining > 0);
  // Ehdotettu tai tehty lisätäppä, jonka pohjatyö ei ole tänään näkyvissä (esim. jaksottainen kuun lopussa)
  const orphanAddons = others.flatMap((t) => addonsFor(t.id));
  const itemFor = (taskId: string) => planned.find((i) => i.kind === 'task' && i.id === taskId);
  const extras = snap.extras.filter((e) => e.siteId === visit.siteId && (!e.done || (e.doneAt && toISODate(new Date(e.doneAt)) === date)));

  return (
    <div className="card current">
      <div className="spread">
        <div className="grow">
          <h3>{site?.name}</h3>
          <div className="muted small">
            Käynti alkoi {formatClock(visit.start)} · <span className="timer">{formatTimer(activeMs(visit.start, now, dayPauses, now))}</span>
            {onPause && <> · ⏸ tauolla</>}
          </div>
        </div>
        <button
          className="btn sm"
          onClick={async () => {
            const removed = await A.endVisit(visitId);
            track('visit.end');
            if (removed) {
              toast(`Käynti peruttu: ${site?.name ?? ''}`);
              return;
            }
            toast(`Lähdit kohteesta ${site?.name ?? ''} · käynti ${visitMins(snap, visit)} min`);
            remindReceipt(snap, visit.siteId, date);
          }}
        >
          Lopeta käynti
        </button>
      </div>
      {site?.notes && <p className="small muted">{site.notes}</p>}

      {mainTasks.map((t) => (
        <TaskRow key={t.id} snap={snap} task={t} item={itemFor(t.id)} log={logs.find((l) => l.taskId === t.id)} date={date} now={now} addons={addonsFor(t.id)} />
      ))}
      {orphanAddons.map((a) => (
        <AddonRow key={a.task.id} a={a} date={date} />
      ))}
      {extras.map((e) => (
        <ExtraRow key={e.id} extra={e} date={date} now={now} />
      ))}
      {mainTasks.length === 0 && extras.length === 0 && (
        <p className="muted small">Ei suunniteltuja töitä tässä kohteessa. Valitse alta, jos teet jotain muuta.</p>
      )}
      <SiteOrderButton snap={snap} siteId={visit.siteId} />
      {/* Lisätäpät (plussat, jaksottainen) eivät ole tässä listassa: harvinaiset merkitään viikko- tai kuukausinäkymästä */}
      {others.length > 0 && (
        <details onToggle={(e) => e.currentTarget.open && track('today.others')}>
          <summary>Muut tämän kohteen työt ({others.length})</summary>
          {others.map((t) => (
            <TaskRow key={t.id} snap={snap} task={t} log={logs.find((l) => l.taskId === t.id)} date={date} now={now} />
          ))}
        </details>
      )}
    </div>
  );
}

/** Käynnillä: kirjaa tilaus tähän kohteeseen. */
function SiteOrderButton({ snap, siteId }: { snap: Snapshot; siteId: string }) {
  const [open, setOpen] = useState(false);
  const n = openOrders(snap.orders).filter((i) => i.siteId === siteId).length;
  return (
    <>
      <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setOpen(true)}>
        🛒 Tilaus{n ? ` (${n})` : ''}
      </button>
      {open && <OrdersSheet snap={snap} defaultSiteId={siteId} onClose={() => setOpen(false)} />}
    </>
  );
}

interface AddonInfo {
  task: Task;
  log?: TaskLog;
  suggested: boolean;
  /** Pohjatyö on suunnitelmassa, mutta lisätäppä jäi pois kuorman vuoksi */
  crowded: boolean;
  /** Tilanne, kun lisätäppää ei ehdoteta (esim. "21 pv edellisestä", "tehtävä viim. 31.12.") */
  since: string;
  estimateMin: number;
}

function AddonRow({ a, date }: { a: AddonInfo; date: string }) {
  const done = !!a.log;
  const since = a.since;
  const label = addonBadge(a.task);
  const est = `~${Math.round(a.estimateMin)} min`;
  return (
    <button
      className={`addon ${a.suggested && !done ? 'suggested' : ''} ${done ? 'done' : ''}`}
      onClick={async () => {
        if (done) {
          await A.undoDone(a.log!.id);
          track('task.undo');
          toast(`${label}: merkintä peruttu`);
        } else {
          await A.markDone(date, a.task);
          track('addon.done');
          toast(`✓ ${label} merkitty`, 'ok');
        }
      }}
      aria-pressed={done}
    >
      <span className="addon-box">{done ? '✓' : ''}</span>
      <span className="grow">
        {isPlus(a.task) ? (
          <>
            + {a.task.name.replace(/\s*\(plus\)/i, '')} <b>plus</b>
          </>
        ) : (
          <>+ {a.task.name}</>
        )}
        <span className="small muted">
          {' '}
          · {done ? 'tehty tänään' : a.suggested ? `ehdotetaan tänään · ${est}` : a.crowded ? `${since} · ${est} · jää pois, päivä täynnä` : `${since} · ${est}`}
        </span>
        {a.task.notes && !done && <span className="small muted" style={{ display: 'block', fontStyle: 'italic' }}>{a.task.notes}</span>}
      </span>
    </button>
  );
}

function TaskRow({ snap, task, item, log, date, now, addons = [] }: { snap: Snapshot; task: Task; item?: PlanItem; log?: TaskLog; date: string; now: number; addons?: AddonInfo[] }) {
  const [open, setOpen] = useState(false);
  const running = !!log?.segments.some((s) => s.end === undefined);
  const runningStart = log?.segments.find((s) => s.end === undefined)?.start;
  const done = !!log?.done;
  const spentMs = log ? segmentsMinutes(log.segments, now) * MIN : 0;
  const reason = item ? REASON_LABEL[item.reason] : '';
  return (
    <>
    <div className="task">
      <button
        className={`task-main ${running ? 'running' : ''} ${done ? 'done' : ''}`}
        onClick={async () => {
          if (done) return;
          // Käynnissä oleva pysähtyy suoraan; aloitus avaa paneelin, jossa alkua voi siirtää −1 min
          if (running) {
            await A.toggleTask(date, task);
            toast(`⏸ ${task.name} pysäytetty · ${Math.round(spentMs / MIN)} min`);
            return;
          }
          setOpen(true);
          track('task.sheet');
        }}
        disabled={done}
        aria-label={running ? `Pysäytä ${task.name}` : `Aloita ${task.name}`}
      >
        <span className="play" aria-hidden>
          {done ? '✓' : running ? '⏸' : '▶'}
        </span>
        <span className="task-body">
        <div className="spread">
          <b>{task.name}</b>
          {running ? (
            <span className="timer">{formatTimer(spentMs)}</span>
          ) : spentMs > 0 ? (
            <span className="muted small">{formatMinutes(spentMs / MIN)}</span>
          ) : item ? (
            <span className="muted small">
              {item.quickFromMin !== undefined ? `⚡ ~${Math.round(item.estimateMin)} min (norm. ${Math.round(item.quickFromMin)})` : `~${Math.round(item.estimateMin)} min`}
            </span>
          ) : null}
        </div>
        <div className="small muted">
          {done ? 'Valmis' : running ? 'Kello käy' : spentMs > 0 ? 'Pysäytetty' : 'Aloita kello'}
          {reason && !done && (
            <>
              {' '}
              · <span className={item?.reason === 'overdue' || item?.reason === 'forced' ? 'behind' : ''}>{reason}</span>
            </>
          )}
          {!item && !done && <> · {freqLabel(task.frequency)}</>}
        </div>
        {task.notes && !done && <div className="small muted" style={{ marginTop: 2, fontStyle: 'italic' }}>{task.notes}</div>}
        </span>
      </button>
      <button
        className={`task-check ${done ? 'done' : ''}`}
        aria-label={done ? 'Kumoa valmis' : 'Merkitse valmiiksi'}
        onClick={async () => {
          if (done && log) {
            await A.undoDone(log.id);
            track('task.undo');
            toast(`${task.name} palautettu tekemättömäksi`);
          } else {
            await A.markDone(date, task);
            track('task.done');
            toast(`✓ ${task.name} valmis${spentMs > 0 ? ` · ${Math.round(spentMs / MIN)} min` : ''}`, 'ok');
          }
        }}
      >
        ✓<span className="check-label">{done ? 'kumoa' : 'valmis'}</span>
      </button>
    </div>
    {running && runningStart !== undefined && (
      <button className="task-edit" onClick={() => { setOpen(true); track('task.sheet'); }}>
        Aloitettu {formatClock(runningStart)} · <span className="task-edit-link">muokkaa</span>
      </button>
    )}
    {addons.map((a) => (
      <AddonRow key={a.task.id} a={a} date={date} />
    ))}
    {open && <TimerSheet snap={snap} date={date} task={task} estimateMin={item?.estimateMin ?? task.estimateMin} now={now} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExtraRow({ extra, date, now }: { extra: ExtraTask; date: string; now: number }) {
  const running = extra.segments.some((s) => s.end === undefined);
  const spentMs = segmentsMinutes(extra.segments, now) * MIN;
  return (
    <div className="task">
      <button
        className={`task-main ${running ? 'running' : ''} ${extra.done ? 'done' : ''}`}
        onClick={async () => {
          if (extra.done) return;
          await A.toggleExtra(date, extra.id);
          toast(running ? `⏸ ${extra.name} pysäytetty` : `▶ ${extra.name} aloitettu`, running ? 'info' : 'run');
        }}
        disabled={extra.done}
      >
        <span className="play" aria-hidden>
          {extra.done ? '✓' : running ? '⏸' : '▶'}
        </span>
        <span className="task-body">
          <div className="spread">
            <b>{extra.name}</b>
            {running ? <span className="timer">{formatTimer(spentMs)}</span> : <span className="muted small">~{extra.estimateMin} min</span>}
          </div>
          <div className="small muted">Lisätyö</div>
        </span>
      </button>
      <button
        className={`task-check ${extra.done ? 'done' : ''}`}
        onClick={async () => {
          await A.markExtraDone(extra.id, !extra.done);
          toast(extra.done ? `${extra.name} palautettu` : `✓ ${extra.name} valmis`, extra.done ? 'info' : 'ok');
        }}
      >
        ✓<span className="check-label">{extra.done ? 'kumoa' : 'valmis'}</span>
      </button>
    </div>
  );
}

function Timeline({ snap, plan, date, hideSiteId }: { snap: Snapshot; plan: DayPlan; date: string; hideSiteId?: string }) {
  const entries = plan.timeline.filter((e) => !(e.kind === 'stop' && e.stop.siteId === hideSiteId));
  if (entries.length === 0) {
    return plan.doneItems.length > 0 ? (
      <div className="card">
        <b>Kaikki päivän työt tehty 🎉</b>
        <p className="muted small" style={{ marginBottom: 0 }}>
          {plan.suggestions.length ? 'Katso alta, mitä voisit tehdä etuajassa.' : 'Ei ehdotettavia töitä.'}
        </p>
      </div>
    ) : null;
  }
  return (
    <>
      <h2>{hideSiteId ? 'Seuraavaksi' : 'Päivän suunnitelma'}</h2>
      {entries.map((e) =>
        e.kind === 'break' ? (
          <div key={`b${e.brk.at}`} className="timeline-break">
            {e.brk.siteName ? '🍲' : '☕'} Tauko n. {formatClock(e.brk.at)} ({Math.round(e.brk.min)} min)
            {e.brk.siteName ? ` · lounas: ${e.brk.siteName}` : e.brk.during && ' · kesken käynnin'}
          </div>
        ) : (
          <div key={`s${e.stop.siteId ?? "muut"}`} className={`card${e.stop.window ? ' has-window' : ''}`}>
            <div className="spread">
              <div className="grow">
                <h3>{e.stop.siteName}</h3>
                <div className="muted small">
                  n. {formatClock(e.stop.estStart)}–{formatClock(e.stop.estEnd)}
                  {e.stop.travelMin > 0 && <> · siirtymä ~{Math.round(e.stop.travelMin)} min</>}
                  {e.stop.lunch && <> · 🍲 lounas{e.stop.lunchAfter ? ' töiden jälkeen' : ''}</>}
                </div>
                {e.stop.window && (
                  <div className="small" style={{ marginTop: 4 }}>
                    <span className="badge bad window-badge">
                      <span aria-hidden="true">⏰</span> Aloitus klo {formatClock(e.stop.window.start)}–{formatClock(e.stop.window.end)}
                    </span>
                    {e.stop.late && <div className="behind small">Aikaikkuna ohi.</div>}
                  </div>
                )}
              </div>
              {e.stop.siteId && (
                <button className="btn primary sm" onClick={() => arrive(snap, date, e.stop.siteId!, 'visit.plan')}>
                  Aloita
                </button>
              )}
            </div>
            <ul className="stop-items">
              {e.stop.lunch && e.stop.items.length === 0 && (
                <li>
                  <span>🍲 Lounas (mikro kerhohuoneessa)</span>
                </li>
              )}
              {e.stop.items.filter((i) => !(i.status && isAddon(i.status.task) && e.stop.items.some((b) => b.id === i.status!.task.linkedTaskId))).map((i) => {
                const plus = e.stop.items.filter((a) => a.status && isAddon(a.status.task) && a.status.task.linkedTaskId === i.id);
                return (
                <li key={i.key}>
                  <span>
                    {i.name}{' '}
                    {plus.map((a) => (
                      <span key={a.key} className="badge warn" style={{ marginRight: 4 }}>
                        + {addonBadge(a.status!.task)}
                      </span>
                    ))}{' '}
                    {i.quickFromMin !== undefined ? (
                      <span className="badge warn" title="Pikaversio" aria-label="Pikaversio">
                        ⚡
                      </span>
                    ) : (
                      REASON_LABEL[i.reason] && (
                        <span className={`badge ${i.reason === 'overdue' || i.reason === 'forced' ? 'bad' : i.reason === 'active' ? 'run' : ''}`}>
                          {REASON_LABEL[i.reason]}
                        </span>
                      )
                    )}
                  </span>
                  <span className="muted small" style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {Math.round(i.estimateMin + plus.reduce((s, a) => s + a.estimateMin, 0))} min
                    {i.quickFromMin !== undefined && <span style={{ display: 'block' }}>norm. {Math.round(i.quickFromMin)}</span>}
                  </span>
                </li>
                );
              })}
            </ul>
            {e.stop.siteId === null && (
              <div className="small muted" style={{ marginTop: 6 }}>
                {e.stop.items.map((i) => (
                  <ExtraQuick key={i.key} snap={snap} id={i.id} date={date} />
                ))}
              </div>
            )}
          </div>
        ),
      )}
      {plan.availableMin > 0 && (
        <p className="muted small">
          Kuormitus {Math.round(plan.load * 100)} % · työtä {formatMinutes(plan.workMin)} / {formatMinutes(plan.availableMin)}
          {plan.learnedDays >= 2 && (
            <>
              <br />
              Reitin järjestys opittu {plan.learnedDays} {WEEKDAY_ELATIVE_PL[weekday(plan.date)]}
            </>
          )}
        </p>
      )}
    </>
  );
}

function ExtraQuick({ snap, id, date }: { snap: Snapshot; id: string; date: string }) {
  const e = snap.extras.find((x) => x.id === id);
  if (!e) return null;
  const running = e.segments.some((s) => s.end === undefined);
  return (
    <div className="btn-row" style={{ marginTop: 6 }}>
      <button className="btn sm" onClick={() => A.toggleExtra(date, id)}>
        {running ? 'Pysäytä' : 'Aloita'}: {e.name}
      </button>
      <button className="btn sm" onClick={() => A.markExtraDone(id, true)}>
        ✓ Valmis
      </button>
    </div>
  );
}

function DoneToday({ snap, date }: { snap: Snapshot; date: string }) {
  const [open, setOpen] = useState(false);
  const logs = snap.logs.filter((l) => l.date === date && l.done).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
  if (!logs.length) return null;
  const total = logs.reduce((s, l) => s + segmentsMinutes(l.segments, Date.now()), 0);
  return (
    <>
      <h2 onClick={() => setOpen(!open)} style={{ cursor: 'pointer' }}>
        Tehty tänään ({logs.length}) {open ? '▾' : '▸'}
      </h2>
      {open && (
        <div className="card">
          {logs.map((l) => {
            const t = snap.tasks.find((t) => t.id === l.taskId);
            const m = segmentsMinutes(l.segments, Date.now());
            return (
              <div key={l.id} className="spread" style={{ padding: '6px 0' }}>
                <span>
                  {siteName(snap, l.siteId)} – {t?.name ?? '(poistettu työ)'}
                </span>
                <span className="row">
                  <span className="muted small">{m > 0 ? formatMinutes(m) : 'kuitattu'}</span>
                  <button className="btn ghost sm" onClick={() => A.undoDone(l.id)}>
                    Kumoa
                  </button>
                </span>
              </div>
            );
          })}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Kellotettu yhteensä {formatMinutes(total)}
          </p>
        </div>
      )}
    </>
  );
}
