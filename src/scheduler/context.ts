import type { OrdersData } from './orders';
import type { DayStatus, ExtraTask, Settings, Site, Task, TaskLog, Visit, WorkDay } from '../db/schema';
import { addDays, mondayOf, parseISODate, toISODate, weekday } from '../lib/dates';
import { holidayName } from '../lib/holidays';

/** Kaikki suunnitteluun tarvittava data yhdessä paketissa. */
export interface Snapshot {
  settings: Settings;
  sites: Site[];
  tasks: Task[];
  logs: TaskLog[];
  visits: Visit[];
  days: WorkDay[];
  extras: ExtraTask[];
  /** Kuukausityö-ilmoitukset: reportKey → ilmoitusaika (ms) */
  reports?: Record<string, number>;
  /** Tilauslista (kv 'orders') */
  orders?: OrdersData;
}

export type EffectiveStatus = DayStatus | 'weekend';

export interface Context {
  snap: Snapshot;
  dayMap: Map<string, WorkDay>;
  /** Tehdyt kirjaukset tehtävittäin, uusin ensin */
  doneByTask: Map<string, TaskLog[]>;
  statusOf(date: string): EffectiveStatus;
  isWorkingDay(date: string): boolean;
}

export function buildContext(snap: Snapshot): Context {
  const dayMap = new Map(snap.days.map((d) => [d.date, d]));
  const doneByTask = new Map<string, TaskLog[]>();
  for (const l of snap.logs) {
    if (!l.done) continue;
    const arr = doneByTask.get(l.taskId) ?? [];
    arr.push(l);
    doneByTask.set(l.taskId, arr);
  }
  for (const arr of doneByTask.values()) arr.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0) || b.date.localeCompare(a.date));

  const statusOf = (date: string): EffectiveStatus => {
    const explicit = dayMap.get(date)?.status;
    if (explicit) return explicit;
    if (weekday(date) > 5) return 'weekend';
    if (holidayName(date)) return 'holiday';
    return 'normal';
  };
  return {
    snap,
    dayMap,
    doneByTask,
    statusOf,
    isWorkingDay: (date) => statusOf(date) === 'normal',
  };
}

export interface Period {
  start: string;
  end: string; // mukaan lukien
  /** Onko työ tehtävänä tällä jaksolla (joka N. kk -työt eivät ole välikuukausina) */
  active: boolean;
}

const monthIdx = (date: string) => {
  const d = parseISODate(date);
  return d.getFullYear() * 12 + d.getMonth();
};

/** Kuukausityö on tehtävänä kuukausina anchor, anchor + n, anchor + 2n … */
export function isActiveMonth(task: Task, date: string): boolean {
  if (task.frequency.type !== 'monthly') return true;
  const n = Math.max(1, task.frequency.everyMonths);
  const anchor = (task.frequency.anchorMonth ?? 1) - 1;
  return (((monthIdx(date) - anchor) % n) + n) % n === 0;
}

/** Seuraava kuukausi (1–12), jona työ on tehtävänä, tämä kuukausi mukaan lukien. */
export function nextActiveMonth(task: Task, date: string): number {
  let idx = monthIdx(date);
  for (let i = 0; i < 12; i++, idx++) {
    const probe = toISODate(new Date(Math.floor(idx / 12), idx % 12, 1));
    if (isActiveMonth(task, probe)) return (idx % 12) + 1;
  }
  return (monthIdx(date) % 12) + 1;
}

/** Joka N. viikko -työ: onko tämän päivän viikko käyntiviikko? */
export function isActiveWeek(task: Task, date: string): boolean {
  const f = task.frequency;
  if (f.type !== 'weekly' || !f.everyWeeks || f.everyWeeks <= 1 || !f.anchorDate) return true;
  const weeks = Math.round((parseISODate(mondayOf(date)).getTime() - parseISODate(mondayOf(f.anchorDate)).getTime()) / (7 * 86_400_000));
  return ((weeks % f.everyWeeks) + f.everyWeeks) % f.everyWeeks === 0;
}

/** Seuraavan käyntiviikon maanantai (tämä viikko mukaan lukien). */
export function nextActiveWeek(task: Task, date: string): string {
  let mon = mondayOf(date);
  for (let i = 0; i < 53 && !isActiveWeek(task, mon); i++) mon = addDays(mon, 7);
  return mon;
}

export function periodOf(task: Task, date: string): Period {
  if (task.frequency.type === 'weekly') {
    const start = mondayOf(date);
    return { start, end: addDays(start, 6), active: isActiveWeek(task, date) };
  }
  if (task.frequency.type === 'interval') return { start: date, end: date, active: true }; // ks. taskStatus
  // Jakso on aina yksi kalenterikuukausi
  const d = parseISODate(date);
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { start: toISODate(start), end: toISODate(end), active: isActiveMonth(task, date) };
}

export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
