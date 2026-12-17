// Käynnissä olevan työn aloitusajan siirto (−1 min / +1 min), kun kello unohtui käynnistää heti.
// Puhtaat funktiot: ottavat päivän tiedot ja palauttavat muuttuneet tietueet.
import { MIN } from '../lib/dates';
import type { ExtraTask, Segment, TaskLog, Visit, WorkDay } from './schema';

/**
 * Asiat, jotka päättyivät tai alkoivat tämän verran aloitushetken ympärillä, katsotaan samaan
 * napautukseen kuuluviksi ja ne siirtyvät mukana (esim. edellinen työ kuitattiin juuri ennen).
 */
export const LINK_MS = MIN;

export interface ShiftData {
  logs: TaskLog[];
  extras: ExtraTask[];
  visits: Visit[];
  day?: WorkDay;
}

export interface ShiftInfo {
  /** Käynnissä olevan jakson nykyinen alku */
  start: number;
  /** Aikaisin ja myöhäisin sallittu uusi alku */
  min: number;
  max: number;
  /** Työt ja lisätyöt, joiden jakso päättyi aloitushetkellä: niiden loppu siirtyy mukana */
  linkedLogs: { id: string; segStart: number; segEnd: number }[];
  linkedExtras: { id: string; name: string; segStart: number; segEnd: number }[];
  /** Käynti alkoi samalla napautuksella: sen alku siirtyy mukana */
  visitLinked: boolean;
}

const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= LINK_MS;
const runningSeg = (segs: Segment[]) => segs.find((s) => s.end === undefined);

/** Paljonko käynnissä olevan työn alkua voi siirtää ja mitä siirtyy mukana. undefined = kello ei käy. */
export function shiftInfo(data: ShiftData, logId: string, now: number): ShiftInfo | undefined {
  const log = data.logs.find((l) => l.id === logId);
  const seg = log && runningSeg(log.segments);
  if (!log || !seg) return undefined;
  const T = seg.start;
  let min = -Infinity;
  const bound = (t: number) => {
    if (t <= T + LINK_MS) min = Math.max(min, t);
  };
  const linkedLogs: ShiftInfo['linkedLogs'] = [];
  const linkedExtras: ShiftInfo['linkedExtras'] = [];

  // Oman työn aiemmat jaksot: ei päällekkäisyyttä
  for (const s of log.segments) if (s !== seg && s.end !== undefined) bound(s.end);
  // Muut työt: juuri päättynyt siirtyy mukana (vähintään minuutti jää), aiemmat ovat rajana
  for (const l of data.logs) {
    if (l.id === logId) continue;
    for (const s of l.segments) {
      if (s.end === undefined) continue;
      if (near(s.end, T)) {
        linkedLogs.push({ id: l.id, segStart: s.start, segEnd: s.end });
        min = Math.max(min, s.start + MIN);
      } else bound(s.end);
    }
  }
  for (const e of data.extras) {
    for (const s of e.segments) {
      if (s.end === undefined) continue;
      if (near(s.end, T)) {
        linkedExtras.push({ id: e.id, name: e.name, segStart: s.start, segEnd: s.end });
        min = Math.max(min, s.start + MIN);
      } else bound(s.end);
    }
  }
  // Tauot: kellon käynnistys päätti tauon, joten juuri päättynyt tauko lyhenee mukana
  for (const p of data.day?.pauses ?? []) {
    if (p.end === undefined) continue;
    if (near(p.end, T)) min = Math.max(min, p.start);
    else bound(p.end);
  }
  // Käynti: jos se alkoi samalla napautuksella, sen alku siirtyy mukana; muuten käynnin alku on raja
  const visit = data.visits.find((v) => v.id === log.visitId);
  const visitLinked = !!visit && near(visit.start, T);
  if (visit && !visitLinked) bound(visit.start);
  if (visitLinked) {
    for (const v of data.visits) {
      if (v.id === visit!.id || v.end === undefined) continue;
      if (near(v.end, T)) min = Math.max(min, v.start + MIN);
      else bound(v.end);
    }
  }
  // Työpäivän alku: siirtyy mukana, jos päivä alkoi tästä napautuksesta
  if (data.day?.start !== undefined && !near(data.day.start, T)) bound(data.day.start);

  return { start: T, min: Math.min(min, T), max: Math.max(now, T), linkedLogs, linkedExtras, visitLinked };
}

export interface ShiftResult {
  start: number;
  logs: TaskLog[];
  extras: ExtraTask[];
  visits: Visit[];
  day?: WorkDay;
}

/** Siirtää käynnissä olevan työn alkua `deltaMin` minuuttia rajojen sisällä. undefined = ei muutosta. */
export function shiftStart(data: ShiftData, logId: string, deltaMin: number, now: number): ShiftResult | undefined {
  const info = shiftInfo(data, logId, now);
  if (!info) return undefined;
  const T = info.start;
  const to = Math.max(info.min, Math.min(info.max, T + deltaMin * MIN));
  if (to === T) return undefined;
  const moveEnd = (segs: Segment[]) => segs.map((s) => (s.end !== undefined && near(s.end, T) ? { ...s, end: to } : s));
  const doneAt = (d: number | undefined) => (near(d, T) ? to : d);

  const logs: TaskLog[] = [];
  for (const l of data.logs) {
    if (l.id === logId) logs.push({ ...l, segments: l.segments.map((s) => (s.end === undefined ? { ...s, start: to } : s)) });
    else if (info.linkedLogs.some((x) => x.id === l.id)) logs.push({ ...l, segments: moveEnd(l.segments), doneAt: doneAt(l.doneAt) });
  }
  const extras = data.extras
    .filter((e) => info.linkedExtras.some((x) => x.id === e.id))
    .map((e) => ({ ...e, segments: moveEnd(e.segments), doneAt: doneAt(e.doneAt) }));

  const log = data.logs.find((l) => l.id === logId)!;
  const visits: Visit[] = [];
  if (info.visitLinked) {
    for (const v of data.visits) {
      if (v.id === log.visitId) visits.push({ ...v, start: to });
      else if (v.end !== undefined && near(v.end, T)) visits.push({ ...v, end: to });
    }
  }

  let day: WorkDay | undefined;
  if (data.day) {
    const pauses = data.day.pauses.map((p) => (p.end !== undefined && near(p.end, T) ? { ...p, end: Math.max(p.start, to) } : p));
    const startMoves = near(data.day.start, T);
    if (startMoves || pauses.some((p, i) => p !== data.day!.pauses[i])) day = { ...data.day, pauses, ...(startMoves ? { start: to } : {}) };
  }
  return { start: to, logs, extras, visits, day };
}

/**
 * Esikatselu ennen kellon käynnistystä: mitä toggleTask tekisi nyt (muut kellot pysähtyvät, tauko
 * päättyy, käynti alkaa tarvittaessa) ja kuinka pitkälle alkua voisi sen jälkeen siirtää.
 */
export function previewStart(data: ShiftData, task: { id: string; siteId: string }, date: string, now: number): ShiftInfo {
  const close = (segs: Segment[]) => segs.map((s) => (s.end === undefined ? { ...s, end: now } : s));
  let visits = data.visits;
  let visit = visits.find((v) => v.end === undefined && v.siteId === task.siteId && v.date === date);
  const day: WorkDay = { ...(data.day ?? { date, pauses: [] }) };
  if (!visit) {
    visit = { id: '__esikatselu-kaynti', date, siteId: task.siteId, start: now };
    visits = [...visits.map((v) => (v.end === undefined ? { ...v, end: now } : v)), visit];
    if (day.start === undefined) day.start = now;
  }
  day.pauses = day.pauses.map((p) => (p.end === undefined ? { ...p, end: now } : p));
  const own = data.logs.find((l) => l.date === date && l.taskId === task.id);
  const logs = data.logs.map((l) => (l === own ? l : { ...l, segments: close(l.segments) }));
  const target: TaskLog = own
    ? { ...own, segments: [...close(own.segments), { start: now }], visitId: own.visitId ?? visit.id }
    : { id: '__esikatselu-tyo', date, taskId: task.id, siteId: task.siteId, visitId: visit.id, segments: [{ start: now }], done: false };
  const hyp: ShiftData = {
    logs: [...logs.filter((l) => l !== own), target],
    extras: data.extras.map((e) => ({ ...e, segments: close(e.segments) })),
    visits,
    day,
  };
  return shiftInfo(hyp, target.id, now)!;
}
