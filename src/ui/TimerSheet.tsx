// Ajastinpaneeli. Kaksi tilaa:
// - käynnistys: aloittamattoman tai pysäytetyn työn napautus avaa tämän; aloitusaikaa voi siirtää
//   −1 / +1 min ennen ▶:tä, ja ▶ käynnistää kellon ja sulkee paneelin
// - muokkaus: käynnissä olevan työn "muokkaa"-napista; −1 / +1 siirtää jo käyvän kellon alkua
// Kummassakin tilassa vahinkokellotuksen voi poistaa kokonaan ("Poista kellotus"), jos työtä ei ole kuitattu.
import { useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import type { Task } from '../db/schema';
import { type ShiftInfo, previewStart, shiftInfo } from '../db/shiftStart';
import { MIN, formatClock, formatMinutes } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { segmentsMinutes } from '../scheduler/estimates';
import { formatTimer } from './hooks';
import { Sheet } from './Sheet';
import { toast } from './toast';

const RotateLeft = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);
const RotateRight = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);
const Play = () => (
  <svg width="38" height="38" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5.5v13l10.5-6.5z" />
  </svg>
);
const Pause = () => (
  <svg width="38" height="38" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </svg>
);

const offText = (min: number) => (min === 0 ? '' : ` (${min < 0 ? '−' : '+'}${Math.abs(min)} min)`);

/** Mitkä muut työt päättyvät samaan hetkeen: "Aula · 13 min" */
function linkedText(snap: Snapshot, info: ShiftInfo, start: number): string[] {
  return [
    ...info.linkedLogs.map((l) => {
      const t = snap.tasks.find((x) => x.id === snap.logs.find((g) => g.id === l.id)?.taskId);
      return `${t?.name ?? 'Edellinen työ'} · ${formatMinutes(Math.max(0, start - l.segStart) / MIN)}`;
    }),
    ...info.linkedExtras.map((e) => `${e.name} · ${formatMinutes(Math.max(0, start - e.segStart) / MIN)}`),
  ];
}

export function TimerSheet({ snap, date, task, estimateMin, now, onClose }: { snap: Snapshot; date: string; task: Task; estimateMin?: number; now: number; onClose: () => void }) {
  // Käynnistystilassa: suunniteltu siirto minuutteina (≤ 0). Muokkaustilassa: tehty siirto yhteensä.
  const [off, setOff] = useState(0);
  const [busy, setBusy] = useState(false);
  const log = snap.logs.find((l) => l.date === date && l.taskId === task.id);
  const running = !!log?.segments.some((s) => s.end === undefined);
  const spentMs = log ? segmentsMinutes(log.segments, now) * MIN : 0;
  const data = {
    logs: snap.logs.filter((l) => l.date === date),
    extras: snap.extras,
    visits: snap.visits.filter((v) => v.date === date),
    day: snap.days.find((d) => d.date === date),
  };
  const site = snap.sites.find((s) => s.id === task.siteId);
  const info = (running && log && shiftInfo(data, log.id, now)) || previewStart(data, task, date, now);
  // Käynnistystilassa aloitus = nyt + siirto, rajattuna
  const plannedStart = Math.max(info.min, now + off * MIN);
  const plannedOff = Math.round((plannedStart - now) / MIN);
  const start = running ? info.start : plannedStart;
  const earlier = start < now - 30_000;
  const canMinus = !busy && start > info.min;
  const canPlus = !busy && (running ? info.start < info.max - 1000 : plannedOff < 0);

  const shiftRunning = async (delta: number) => {
    if (!log || busy) return;
    setBusy(true);
    try {
      const to = await A.shiftTaskStart(date, log.id, delta, now);
      if (to !== undefined) {
        setOff((s) => s + Math.round((to - info.start) / MIN));
        track('task.shift');
      }
    } finally {
      setBusy(false);
    }
  };

  const linked = earlier || running ? linkedText(snap, info, start) : [];

  return (
    <Sheet onClose={onClose}>
      <div className="timer-sheet">
        <div className="spread" style={{ alignItems: 'flex-start' }}>
          <div className="grow">
            <h3 style={{ margin: 0 }}>{task.name}</h3>
            <div className="muted small">
              {site?.name}
              {estimateMin !== undefined && <> · arvio ~{Math.round(estimateMin)} min</>}
              {!running && spentMs > 0 && <> · tehty {formatMinutes(spentMs / MIN)}</>}
            </div>
          </div>
          <button className="btn ghost sm" aria-label="Sulje" onClick={onClose}>
            ✕
          </button>
        </div>

        {running ? (
          <>
            <div className="timer-big">{formatTimer(spentMs)}</div>
            <div className="muted" style={{ textAlign: 'center' }}>
              aloitettu <b className="timer-start">{formatClock(info.start)}</b>
              {offText(off)}
            </div>
          </>
        ) : (
          <>
            <div className="muted" style={{ textAlign: 'center', marginTop: 4 }}>
              {plannedOff === 0 ? 'Aloitus nyt' : 'Aloitit jo'}
            </div>
            <div className="timer-big">{formatClock(plannedStart)}</div>
            <div className="muted" style={{ textAlign: 'center' }}>
              {plannedOff === 0 ? 'Myöhästyitkö? Siirrä aloitusta −1 min -napilla.' : `${-plannedOff} min sitten`}
            </div>
          </>
        )}

        <div className="timer-controls">
          <div className="timer-side">
            <button className="timer-round" aria-label="Aloitus minuutti aiemmaksi" disabled={!canMinus} onClick={() => (running ? shiftRunning(-1) : setOff(plannedOff - 1))}>
              <RotateLeft />
            </button>
            <span className="small">−1 min</span>
          </div>
          <button
            className="timer-main"
            aria-label={running ? `Pysäytä ${task.name}` : `Aloita ${task.name}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (running) {
                  await A.toggleTask(date, task);
                  toast(`⏸ ${task.name} pysäytetty · ${Math.round(spentMs / MIN)} min`);
                } else {
                  const t = Date.now();
                  const to = await A.startTaskAt(date, task, plannedOff, t);
                  track('task.timer');
                  if (plannedOff !== 0) track('task.shift');
                  toast(`▶ ${task.name} aloitettu ${formatClock(to)}${offText(Math.round((to - t) / MIN))}`, 'run');
                }
              } finally {
                setBusy(false);
              }
              onClose();
            }}
          >
            {running ? <Pause /> : <Play />}
          </button>
          <div className="timer-side">
            <button className="timer-round" aria-label="Aloitus minuutti myöhemmäksi" disabled={!canPlus} onClick={() => (running ? shiftRunning(1) : setOff(Math.min(0, plannedOff + 1)))}>
              <RotateRight />
            </button>
            <span className="small">+1 min</span>
          </div>
        </div>

        {(linked.length > 0 || (info.visitLinked && earlier)) && (
          <div className="timer-linked small">
            {linked.length > 0 && (
              <div>
                <span className="muted">Edellinen työ päättyy samaan hetkeen: </span>
                <b>{linked.join(', ')}</b>
              </div>
            )}
            {info.visitLinked && earlier && <div className="muted">Käynnin alku siirtyy mukana.</div>}
          </div>
        )}

        {running && (
          <button
            className="btn timer-done"
            onClick={async () => {
              await A.markDone(date, task);
              track('task.done');
              toast(`✓ ${task.name} valmis${spentMs > 0 ? ` · ${Math.round(spentMs / MIN)} min` : ''}`, 'ok');
              onClose();
            }}
          >
            ✓ Valmis
          </button>
        )}

        {log && !log.done && log.segments.length > 0 && (
          <button
            className="btn ghost timer-delete"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Poistetaanko kellotus: ${task.name} (${formatMinutes(spentMs / MIN)})? Työ palaa tekemättömäksi.`)) return;
              await A.deleteTaskTiming(log.id);
              track('task.deleteTiming');
              toast(`${task.name}: kellotus poistettu`);
              onClose();
            }}
          >
            Poista kellotus
          </button>
        )}
      </div>
    </Sheet>
  );
}
