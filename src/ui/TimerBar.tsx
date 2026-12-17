// Pysyvä kellopalkki: näkyy alanavigaation yläpuolella kaikilla välilehdillä, kun jokin kello käy.
// Napautus avaa ajastinpaneelin, vasen nappi pysäyttää ja ✓ merkitsee työn valmiiksi.
import { useState } from 'react';
import * as A from '../db/actions';
import { track } from '../db/usage';
import { MIN, formatClock } from '../lib/dates';
import type { Snapshot } from '../scheduler/context';
import { segmentsMinutes } from '../scheduler/estimates';
import { formatTimer, useNow } from './hooks';
import { TimerSheet } from './TimerSheet';
import { toast } from './toast';

const openSegment = (segs: { start: number; end?: number }[]) => segs.find((s) => s.end === undefined);

/** Käynnissä oleva työ tai lisätyö, jos sellainen on. */
export function runningTimer(snap: Snapshot) {
  const log = snap.logs.find((l) => openSegment(l.segments));
  if (log) {
    const task = snap.tasks.find((t) => t.id === log.taskId);
    if (task) return { kind: 'task' as const, log, task, segments: log.segments, siteId: log.siteId as string | undefined, name: task.name };
  }
  const extra = snap.extras.find((e) => openSegment(e.segments));
  if (extra) return { kind: 'extra' as const, extra, segments: extra.segments, siteId: extra.siteId, name: extra.name };
  return undefined;
}

export function TimerBar({ snap }: { snap: Snapshot }) {
  const now = useNow(1000);
  const [open, setOpen] = useState(false);
  const run = runningTimer(snap);
  if (!run) return null;
  const start = openSegment(run.segments)?.start ?? now;
  const spentMs = segmentsMinutes(run.segments, now) * MIN;
  const site = run.siteId ? snap.sites.find((s) => s.id === run.siteId)?.name : undefined;
  const date = run.kind === 'task' ? run.log.date : run.extra.date;

  const pause = async () => {
    if (run.kind === 'task') await A.toggleTask(date, run.task);
    else await A.toggleExtra(date, run.extra.id);
    track('timerbar.pause');
    toast(`⏸ ${run.name} pysäytetty · ${Math.round(spentMs / MIN)} min`);
  };
  const done = async () => {
    if (run.kind === 'task') await A.markDone(date, run.task);
    else await A.markExtraDone(run.extra.id, true);
    track('timerbar.done');
    toast(`✓ ${run.name} valmis · ${Math.round(spentMs / MIN)} min`, 'ok');
  };

  return (
    <>
      <div className="timerbar" role="region" aria-label="Käynnissä oleva kello">
        <div className="timerbar-main">
          <button type="button" className="timerbar-pause" onClick={pause} aria-label={`Pysäytä ${run.name}`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
          <button
            type="button"
            className="timerbar-open"
            onClick={() => {
              if (run.kind !== 'task') return;
              setOpen(true);
              track('timerbar.open');
            }}
            aria-label={run.kind === 'task' ? `Avaa ajastinpaneeli: ${run.name}` : run.name}
          >
            <span className="timerbar-text">
              <b>{run.name}</b>
              <span>
                {site ? `${site} · ` : ''}alkoi {formatClock(start)}
              </span>
            </span>
            <span className="timerbar-time">{formatTimer(spentMs)}</span>
          </button>
        </div>
        <button type="button" className="timerbar-done" onClick={done} aria-label={`Merkitse valmiiksi: ${run.name}`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </button>
      </div>
      {open && run.kind === 'task' && <TimerSheet snap={snap} date={date} task={run.task} now={now} onClose={() => setOpen(false)} />}
    </>
  );
}
