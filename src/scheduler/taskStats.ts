import { type Site, type Task, isAddon } from '../db/schema';
import { parseISODate, weekday } from '../lib/dates';
import type { Context, Snapshot } from './context';
import { dayBreakdown } from './dayBreakdown';
import { median, segmentsMinutes } from './estimates';
import { taskStatus } from './obligations';

/** Tilastot-näkymän työajat ja historia. Puhtaita funktioita, ei tallennettua dataa. */

export interface DurationStats {
  n: number;
  min: number;
  max: number;
  median: number;
  mean: number;
  /** Keskihajonta (otoskeskihajonta, n − 1); 0, jos kertoja on alle kaksi */
  sd: number;
}

export function durationStats(xs: number[]): DurationStats | undefined {
  if (xs.length === 0) return undefined;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1)) : 0;
  return { n: xs.length, min: Math.min(...xs), max: Math.max(...xs), median: median(xs), mean, sd };
}

/** Yksi kellotettu tekokerta */
export interface Run {
  date: string;
  min: number;
}

/**
 * Tehtävien kellotetut kerrat vanhimmasta uusimpaan. Samat rajaukset kuin arvioissa:
 * vain valmiit ja loppuun kellotetut, 0,5–240 min, eikä plus-kierroksia (pohjatyö + plus samana päivänä),
 * koska ne eivät kuvaa tavallista kierrosta. Lisätäpillä (plus) ei ole omaa kellotusta.
 */
export function taskRuns(snap: Snapshot): Map<string, Run[]> {
  const addonBase = new Map(snap.tasks.filter(isAddon).map((a) => [a.id, a.linkedTaskId!]));
  const plusDays = new Set<string>();
  for (const l of snap.logs) {
    const baseId = l.done && l.segments.length === 0 ? addonBase.get(l.taskId) : undefined;
    if (baseId) plusDays.add(`${baseId}@${l.date}`);
  }
  const runs = new Map<string, Run[]>();
  for (const l of snap.logs) {
    if (!l.done || l.segments.length === 0 || !l.segments.every((s) => s.end)) continue;
    if (plusDays.has(`${l.taskId}@${l.date}`)) continue;
    const min = segmentsMinutes(l.segments, 0);
    if (min < 0.5 || min > 240) continue;
    const arr = runs.get(l.taskId) ?? [];
    arr.push({ date: l.date, min });
    runs.set(l.taskId, arr);
  }
  for (const arr of runs.values()) arr.sort((a, b) => a.date.localeCompare(b.date));
  return runs;
}

/** Saman työn eri nimet samaan ryhmään (esim. Kaakelipolun "Pesulan siivous" = muiden "Pesula ja kuivaushuone") */
const TYPE_ALIAS: Record<string, string> = {
  'Pesulan siivous': 'Pesula ja kuivaushuone',
  Kuivaushuone: 'Pesula ja kuivaushuone',
};
const TYPE_SHORT: Record<string, string> = {
  'Porrashuoneet ylhäältä alas': 'Porrashuoneet',
  'Pesula ja kuivaushuone': 'Pesula',
  'Porrasaskelmat (plus)': 'Plus',
  'Irtaimistovarastojen siivous': 'Varastot',
  'Kerhohuoneen siivous': 'Kerhohuone',
  'Pesulan jaksottainen siivous': 'Pesula, jaksottainen',
  'Sauna (plus)': 'Sauna plus',
};

/** Työtyyppi: työn nimi, samaa tarkoittavat nimet yhdistettynä */
export const workType = (name: string) => TYPE_ALIAS[name] ?? name;
export const workTypeShort = (type: string) => TYPE_SHORT[type] ?? type;

export interface TaskDurations {
  task: Task;
  site?: Site;
  runs: Run[];
  stats: DurationStats;
}

export interface WorkTypeStats {
  type: string;
  label: string;
  /** Kohteittain, tyypillisimmän keston mukaan pisimmästä lyhimpään */
  tasks: TaskDurations[];
  /** Kaikki tyypin kellotukset yhdessä */
  all: DurationStats;
  allRuns: number[];
}

/** Kellotetut työt työtyypeittäin, eniten kellotettu tyyppi ensin. */
export function workTypeStats(snap: Snapshot, runs = taskRuns(snap)): WorkTypeStats[] {
  const groups = new Map<string, TaskDurations[]>();
  for (const task of snap.tasks) {
    const r = runs.get(task.id);
    if (!r?.length) continue;
    const type = workType(task.name);
    const arr = groups.get(type) ?? [];
    arr.push({ task, site: snap.sites.find((s) => s.id === task.siteId), runs: r, stats: durationStats(r.map((x) => x.min))! });
    groups.set(type, arr);
  }
  return [...groups]
    .map(([type, tasks]) => {
      const allRuns = tasks.flatMap((t) => t.runs.map((r) => r.min));
      return {
        type,
        label: workTypeShort(type),
        tasks: tasks.sort((a, b) => b.stats.median - a.stats.median),
        all: durationStats(allRuns)!,
        allRuns,
      };
    })
    .sort((a, b) => b.all.n - a.all.n || a.label.localeCompare(b.label));
}

/** Kellotettu työ (min) arkipäivittäin: ma–pe, kustakin päivästä yksi luku per työpäivä. */
export function weekdayWork(snap: Snapshot, ctx: Context, before: string, now = Date.now()): { weekday: number; days: number[]; stats?: DurationStats }[] {
  const byWd = new Map<number, number[]>();
  for (const d of snap.days) {
    if (d.date >= before || !ctx.isWorkingDay(d.date)) continue;
    const bd = dayBreakdown(snap, d.date, now);
    const m = bd?.totals.task ?? 0;
    if (m < 1) continue;
    const wd = weekday(d.date);
    byWd.set(wd, [...(byWd.get(wd) ?? []), m]);
  }
  return [1, 2, 3, 4, 5].map((wd) => {
    const days = byWd.get(wd) ?? [];
    return { weekday: wd, days, stats: durationStats(days) };
  });
}

/** ok = jakson kerrat tehty tai aikaa on, soon = joustoa ei enää ole, late = myöhässä, off = ei tämän jakson työ tai ei tietoa */
export type HistoryState = 'ok' | 'soon' | 'late' | 'off';

export interface HistoryItem {
  task: Task;
  state: HistoryState;
  /** Päiviä edellisestä kerrasta; undefined = ei koskaan tehty */
  daysSince?: number;
  lastDate?: string;
  /** Jäljellä olevat sallitut työpäivät jaksossa (tämä päivä mukaan lukien) */
  remainingWorkDays: number;
  /** Liukuvan välin työ: montako päivää yli */
  overDays?: number;
}

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / DAY_MS);
/** Liukuvan välin työ (esim. plus 30 pv): näin monta päivää ennen määräpäivää se on "pian" */
const INTERVAL_SOON_DAYS = 3;

export function historyItem(task: Task, today: string, ctx: Context): HistoryItem {
  const st = taskStatus(task, today, ctx);
  const lastDate = st.lastDone?.date;
  const daysSince = lastDate ? daysBetween(lastDate, today) : undefined;
  let state: HistoryState = 'ok';
  let overDays: number | undefined;
  if (task.frequency.type === 'interval') {
    const every = task.frequency.days;
    // Ei vielä tehty: ei tietoa, milloin edellinen kerta oli
    if (st.doneToday) state = 'ok';
    else if (daysSince === undefined) state = 'off';
    else if (daysSince > every) {
      state = 'late';
      overDays = daysSince - every;
    } else if (daysSince >= every - INTERVAL_SOON_DAYS) state = 'soon';
  } else if (!st.activePeriod || st.required === 0) state = 'off';
  else if (st.overdue > 0 || (st.remaining > 0 && st.remainingWorkDays === 0)) state = 'late';
  // Pian: jäljellä olevia kertoja on yhtä monta kuin sallittuja työpäiviä, eli joustoa ei enää ole
  else if (st.remaining > 0 && st.remainingWorkDays <= st.remaining) state = 'soon';
  return { task, state, daysSince, lastDate, remainingWorkDays: st.remainingWorkDays, overDays };
}

const SEVERITY: Record<HistoryState, number> = { late: 3, soon: 2, ok: 1, off: 0 };

export interface HistoryGrid {
  /** Sarakkeiden työtyypit, yleisin ensin */
  types: string[];
  rows: { site: Site; cells: (HistoryItem | undefined)[] }[];
  /** Myöhässä ja pian erääntyvät, myöhässä ensin */
  attention: HistoryItem[];
  counts: Record<HistoryState, number>;
}

/** Viimeksi tehty -ruudukko: rivit kohteita, sarakkeet työtyyppejä (enintään maxCols yleisintä). */
export function historyGrid(snap: Snapshot, ctx: Context, today: string, maxCols = 7): HistoryGrid {
  const active = snap.tasks.filter((t) => t.active);
  const items = active.map((t) => historyItem(t, today, ctx));
  const sitesPerType = new Map<string, Set<string>>();
  const ownTypes = new Set<string>();
  for (const t of active) {
    const type = workType(t.name);
    sitesPerType.set(type, (sitesPerType.get(type) ?? new Set()).add(t.siteId));
    if (!isAddon(t)) ownTypes.add(type);
  }
  // Vain useammassa kohteessa toistuvat tyypit saavat oman sarakkeen. Lisätäpät (plus, jaksottainen)
  // vasta itsenäisten töiden jälkeen, jotta esim. sauna mahtuu mukaan.
  const types = [...sitesPerType]
    .filter(([, s]) => s.size > 1)
    .sort((a, b) => Number(ownTypes.has(b[0])) - Number(ownTypes.has(a[0])) || b[1].size - a[1].size)
    .slice(0, maxCols)
    .map(([type]) => type);
  const order = new Map(snap.sites.map((s, i) => [s.id, i]));
  const rows = snap.sites
    .filter((s) => active.some((t) => t.siteId === s.id && types.includes(workType(t.name))))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((site) => ({
      site,
      cells: types.map((type) => {
        const own = items.filter((i) => i.task.siteId === site.id && workType(i.task.name) === type);
        return own.sort((a, b) => SEVERITY[b.state] - SEVERITY[a.state])[0];
      }),
    }));
  const attention = items
    .filter((i) => i.state === 'late' || i.state === 'soon')
    .sort((a, b) => SEVERITY[b.state] - SEVERITY[a.state] || (b.overDays ?? 0) - (a.overDays ?? 0) || a.remainingWorkDays - b.remainingWorkDays);
  const counts: Record<HistoryState, number> = { ok: 0, soon: 0, late: 0, off: 0 };
  for (const i of items) counts[i.state]++;
  return { types, rows, attention, counts };
}
