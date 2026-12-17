import { type Segment, isAddon } from '../db/schema';
import { MIN, weekday } from '../lib/dates';
import { activeMs } from '../lib/pauses';
import type { Snapshot } from './context';

const SAMPLE_COUNT = 8;
/** Montako saman viikonpäivän mittausta tarvitaan, ennen kuin päiväkohtaista arviota käytetään */
const WEEKDAY_MIN_SAMPLES = 2;
const WEEKDAY_SAMPLE_COUNT = 6;
/**
 * Käynnin "muu aika" on välineiden valmistelua mutta myös puhelinaikaa, joka joustaa sen mukaan, paljonko
 * aikaa on (kiireisenä päivänä sitä ei juuri ole). Suunnitelmaan otetaan kohteen tavallinen vähimmäismäärä
 * (alaneljännes), korkeintaan 30 min; muuten suunnitelma siirtäisi töitä pois puhelinajan tieltä.
 */
const OVERHEAD_MAX_MIN = 30;
const OVERHEAD_PERCENTILE = 0.25;
/** Siirtymä saman osoitteen talojen välillä, kun mittauksia ei ole */
const SAME_ADDRESS_TRAVEL_MIN = 1;

export function segmentsMinutes(segs: Segment[], now: number): number {
  return segs.reduce((sum, s) => sum + ((s.end ?? now) - s.start), 0) / MIN;
}

export function median(xs: number[]): number {
  return percentile(xs, 0.5);
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

export interface Estimator {
  /** Suunnittelussa käytettävä kesto (hieman varovainen). Päivä annettuna käytetään saman viikonpäivän mittauksia, jos niitä on. */
  task(taskId: string, date?: string): number;
  /** Tyypillinen kesto (mediaani) */
  typical(taskId: string, date?: string): number;
  samples(taskId: string, date?: string): number[];
  /** Siirtymäaika kohteesta toiseen; from = null tarkoittaa päivän alkua */
  travel(from: string | null, to: string): number;
  /** Käynnin "muu aika" (välineet, puhelin ym.), joka ei kuulu tehtäviin. Päivä annettuna käytetään saman viikonpäivän käyntejä, jos niitä on. */
  overhead(siteId: string, date?: string): number;
  /** Käynnin tavallinen "muu aika" (mediaani, ei ylärajaa): toteutuneen käynnin vertailuun */
  overheadTypical(siteId: string, date?: string): number;
}

export function buildEstimator(snap: Snapshot): Estimator {
  const taskById = new Map(snap.tasks.map((t) => [t.id, t]));
  const addressOf = new Map(snap.sites.map((s) => [s.id, s.reportAs ?? s.id]));

  // Tehtävien kestot: uusimmat ensin
  // Tehtävien kestot: kaikki viimeisimmät sekä viikonpäivittäin (esim. perjantain kevyempi kierros)
  const samples = new Map<string, number[]>();
  const byWeekday = new Map<string, number[]>();
  const sortedLogs = [...snap.logs]
    .filter((l) => l.done && l.segments.length > 0 && l.segments.every((s) => s.end))
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  // Plus-kierrokset: pohjatyö kellotettu ja plus merkitty samana päivänä. Ne eivät kuulu
  // pohjatyön tavalliseen kestoon; plussan kesto = plus-kierros − tavallinen kierros.
  const addons = snap.tasks.filter(isAddon);
  const addonBase = new Map(addons.map((a) => [a.id, a.linkedTaskId!]));
  const plusDays = new Set<string>();
  for (const l of snap.logs) {
    // Vain täpällä kuitattu (ei omaa kellotusta): aika sisältyy pohjatyön kellotukseen
    const baseId = l.done && l.segments.length === 0 ? addonBase.get(l.taskId) : undefined;
    if (baseId) plusDays.add(`${baseId}@${l.date}`);
  }
  const plusRounds = new Map<string, { date: string; min: number }[]>();

  for (const l of sortedLogs) {
    const m = segmentsMinutes(l.segments, 0);
    if (m < 0.5 || m > 240) continue;
    if (plusDays.has(`${l.taskId}@${l.date}`)) {
      const arr = plusRounds.get(l.taskId) ?? [];
      arr.push({ date: l.date, min: m });
      plusRounds.set(l.taskId, arr);
      continue;
    }
    const arr = samples.get(l.taskId) ?? [];
    if (arr.length < SAMPLE_COUNT) arr.push(m);
    samples.set(l.taskId, arr);
    const key = `${l.taskId}@${weekday(l.date)}`;
    const wd = byWeekday.get(key) ?? [];
    if (wd.length < WEEKDAY_SAMPLE_COUNT) wd.push(m);
    byWeekday.set(key, wd);
  }
  const samplesFor = (taskId: string, date?: string): number[] => {
    if (date) {
      const wd = byWeekday.get(`${taskId}@${weekday(date)}`);
      if (wd && wd.length >= WEEKDAY_MIN_SAMPLES) return wd;
    }
    return samples.get(taskId) ?? [];
  };
  for (const a of addons) {
    const baseId = a.linkedTaskId!;
    const extra: number[] = [];
    for (const round of plusRounds.get(baseId) ?? []) {
      const normal = samplesFor(baseId, round.date);
      if (!normal.length || extra.length >= SAMPLE_COUNT) continue;
      extra.push(Math.max(1, round.min - median(normal)));
    }
    if (extra.length) samples.set(a.id, extra);
  }

  // Siirtymät ja käyntien ylimääräinen aika
  const travelSamples = new Map<string, number[]>();
  const overheadSamples = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, v: number) => {
    const arr = map.get(key) ?? [];
    arr.push(v);
    map.set(key, arr);
  };
  const dayMap = new Map(snap.days.map((d) => [d.date, d]));
  const visitsByDate = new Map<string, typeof snap.visits>();
  for (const v of snap.visits) {
    const arr = visitsByDate.get(v.date) ?? [];
    arr.push(v);
    visitsByDate.set(v.date, arr);
  }
  const taskTimeByVisit = new Map<string, number>();
  for (const l of [...snap.logs, ...snap.extras]) {
    if (!l.visitId || !l.segments.every((s) => s.end)) continue;
    taskTimeByVisit.set(l.visitId, (taskTimeByVisit.get(l.visitId) ?? 0) + segmentsMinutes(l.segments, 0));
  }
  // Kellottamatta kuitatut työt: niiden aika näkyisi käynnin "muuna aikana", joten sellaisia käyntejä ei käytetä.
  // Lisätäpät (plus, jaksottainen) kuitataan aina ilman kelloa, ja niiden aika sisältyy pohjatyön kellotukseen.
  const untimedVisits = new Set<string>();
  const untimedSiteDays = new Set<string>();
  for (const l of [...snap.logs, ...snap.extras]) {
    if (!l.done || l.segments.length > 0) continue;
    if ('taskId' in l && addonBase.has(l.taskId)) continue;
    if (l.visitId) untimedVisits.add(l.visitId);
    else if ('taskId' in l) untimedSiteDays.add(`${l.siteId}@${l.date}`);
  }
  for (const [date, visits] of [...visitsByDate].sort((a, b) => a[0].localeCompare(b[0]))) {
    visits.sort((a, b) => a.start - b.start);
    const pauses = dayMap.get(date)?.pauses ?? [];
    const overlapsPause = (a: number, b: number) => pauses.some((p) => p.start < b && (p.end ?? Infinity) > a);
    const day = dayMap.get(date);
    if (day?.start && visits[0] && !overlapsPause(day.start, visits[0].start)) {
      const gap = (visits[0].start - day.start) / MIN;
      if (gap >= 0 && gap <= 60) push(travelSamples, `start>${visits[0].siteId}`, gap);
    }
    for (let i = 0; i < visits.length; i++) {
      const v = visits[i];
      if (v.end) {
        const inTasks = taskTimeByVisit.get(v.id) ?? 0;
        // Tauko käynnin aikana ei kasvata kohteen "muuta aikaa"
        const total = activeMs(v.start, v.end, pauses, v.end) / MIN;
        const untimed = untimedVisits.has(v.id) || untimedSiteDays.has(`${v.siteId}@${v.date}`);
        if (inTasks > 0 && !untimed) {
          const other = Math.max(0, total - inTasks);
          push(overheadSamples, v.siteId, other);
          push(overheadSamples, `${v.siteId}@${weekday(date)}`, other);
        }
      }
      const next = visits[i + 1];
      if (next && v.end && next.siteId !== v.siteId && !overlapsPause(v.end, next.start)) {
        const gap = (next.start - v.end) / MIN;
        if (gap >= 0 && gap <= 60) push(travelSamples, `${v.siteId}>${next.siteId}`, gap);
      }
    }
  }

  // Esim. perjantain käynnit ovat usein nopeampia: saman viikonpäivän käynnit, jos niitä on tarpeeksi
  const overheadFor = (siteId: string, date?: string) => {
    const wd = date ? overheadSamples.get(`${siteId}@${weekday(date)}`) : undefined;
    return wd && wd.length >= WEEKDAY_MIN_SAMPLES ? wd.slice(-WEEKDAY_SAMPLE_COUNT) : overheadSamples.get(siteId)?.slice(-SAMPLE_COUNT);
  };

  const typical = (taskId: string, date?: string) => {
    const s = samplesFor(taskId, date);
    if (s.length) return median(s);
    return taskById.get(taskId)?.estimateMin ?? 15;
  };

  return {
    samples: samplesFor,
    typical,
    task(taskId, date) {
      const s = samplesFor(taskId, date);
      if (s.length >= 3) return percentile(s, 0.7);
      return typical(taskId, date);
    },
    travel(from, to) {
      if (from === to) return 0;
      const key = from === null ? `start>${to}` : `${from}>${to}`;
      const direct = travelSamples.get(key);
      if (direct?.length) return median(direct);
      if (from !== null) {
        const reverse = travelSamples.get(`${to}>${from}`);
        if (reverse?.length) return median(reverse);
        // Saman osoitteen talot (esim. Valssikatu 7 A-B ja C-D) ovat vierekkäin
        if (addressOf.get(from) === addressOf.get(to)) return SAME_ADDRESS_TRAVEL_MIN;
      }
      return snap.settings.defaultTravelMin;
    },
    overhead(siteId, date) {
      const s = overheadFor(siteId, date);
      return s?.length ? Math.min(OVERHEAD_MAX_MIN, percentile(s, OVERHEAD_PERCENTILE)) : 0;
    },
    overheadTypical(siteId, date) {
      const s = overheadFor(siteId, date);
      return s?.length ? median(s) : 0;
    },
  };
}
