import type { Task, TaskLog } from '../db/schema';
import { parseISODate, weekday } from '../lib/dates';
import { type Context, datesBetween, periodOf } from './context';

export interface TaskStatus {
  task: Task;
  periodStart: string;
  periodEnd: string;
  /** Jakson vaaditut kerrat (arkipyhät ja lomat huomioiden) */
  required: number;
  done: number;
  remaining: number;
  doneToday: boolean;
  /** Montako kertaa jäljessä tavallisista päivistä (ennen tätä päivää) */
  overdue: number;
  /** Jäljellä olevat sallitut työpäivät jaksossa, tämä päivä mukaan lukien */
  remainingWorkDays: number;
  /** Jäljellä olevat tavalliset (preferred) työpäivät, tämä päivä mukaan lukien */
  remainingPreferredDays: number;
  lastDone?: TaskLog;
  /** Joka N. kk -työ: tehdäänkö tässä kuussa */
  activePeriod: boolean;
  /** Jakson kaikki sallitut päivät ovat vapaita (esim. jouluviikko): työn voi tehdä minä tahansa työpäivänä */
  anyDay?: boolean;
  /** Liukuvan välin työ: päiviä edellisestä kerrasta */
  daysSince?: number;
}

function allowedSet(task: Task): Set<number> {
  return new Set([...task.allowedDays, ...task.preferredDays]);
}

export function taskStatus(task: Task, date: string, ctx: Context): TaskStatus {
  if (task.frequency.type === 'interval') return intervalStatus(task, task.frequency.days, date, ctx);
  const { start, end, active } = periodOf(task, date);
  const allDays = datesBetween(start, end).filter((d) => weekday(d) <= 5);
  const preferred = new Set<number>(task.preferredDays);
  const workingDays = allDays.filter((d) => ctx.isWorkingDay(d));
  // Jos jakson kaikki sallitut päivät ovat vapaita (esim. sauna to/pe jouluviikolla),
  // siirtyvä työ tehdään jonain muuna jakson työpäivänä (sauna: pikainen tarkastussiivous).
  const ownAllowed = allowedSet(task);
  const anyDay = task.holidayPolicy === 'reschedule' && workingDays.length > 0 && !workingDays.some((d) => ownAllowed.has(weekday(d)));
  const allowed = anyDay ? new Set([1, 2, 3, 4, 5]) : ownAllowed;

  let required: number;
  if (task.frequency.type === 'weekly') {
    const times = task.frequency.times;
    let reduce = 0;
    const holidays = allDays.filter((d) => ctx.statusOf(d) === 'holiday');
    const offDays = allDays.filter((d) => {
      const s = ctx.statusOf(d);
      return s === 'vacation' || s === 'sick';
    });
    // Loma/sairas: tuuraaja hoitaa sen päivän tavalliset työt.
    if (task.substituteCovers !== false) reduce += offDays.filter((d) => preferred.has(weekday(d))).length;
    if (task.holidayPolicy === 'skip') {
      // Esim. aula 3x ma/ke/pe: pyhämaanantai → 2x. Aula 2x ma/ke/pe: yksi pyhä ei vähennä (tavallisia päiviä riittää).
      if (preferred.size > 0) reduce += Math.max(0, holidays.filter((d) => preferred.has(weekday(d))).length - Math.max(0, preferred.size - times));
      else reduce += Math.round((times * holidays.length) / 5);
    }
    required = workingDays.length === 0 || !active ? 0 : Math.max(0, times - reduce);
  } else {
    required = workingDays.length === 0 || !active ? 0 : 1;
  }

  const doneLogs = (ctx.doneByTask.get(task.id) ?? []).filter((l) => l.date >= start && l.date <= end);
  const done = doneLogs.length;
  const doneToday = doneLogs.some((l) => l.date === date);
  const remaining = Math.max(0, required - done);

  let overdue = 0;
  if (task.frequency.type === 'weekly' && preferred.size > 0) {
    // Tavallisia päiviä enemmän kuin kertoja (esim. 2x ma/ke/pe): yhden päivän voi ohittaa ilman rästiä
    const preferredDays = workingDays.filter((d) => preferred.has(weekday(d))).length;
    const spare = Math.max(0, preferredDays - required);
    const passed = workingDays.filter((d) => d < date && preferred.has(weekday(d))).length;
    let expected = passed - spare;
    // Varapäivä ei ole jakson ensimmäinen tavallinen päivä: maanantain aula (2x ma/ke/pe), joka jäi tekemättä,
    // on rästi heti seuraavana päivänä. Ei, jos työn sisältävä työ (porrashuoneet) on tehty jaksossa.
    if (spare > 0 && passed > 0 && done === 0) {
      const coverLogs = task.coveredBy ? ctx.doneByTask.get(task.coveredBy) ?? [] : [];
      const covered = coverLogs.some((l) => l.date >= start && l.date <= date);
      if (!covered) expected = Math.max(expected, 1);
    }
    overdue = Math.max(0, Math.min(expected, required) - done);
  }

  const future = workingDays.filter((d) => d >= date);
  const remainingWorkDays = future.filter((d) => allowed.has(weekday(d))).length;
  const remainingPreferredDays = future.filter((d) => preferred.has(weekday(d))).length;

  return {
    task,
    periodStart: start,
    periodEnd: end,
    required,
    done,
    remaining,
    doneToday,
    overdue,
    remainingWorkDays,
    remainingPreferredDays,
    lastDone: ctx.doneByTask.get(task.id)?.[0],
    activePeriod: active,
    anyDay,
  };
}

export function isAllowedOn(task: Task, date: string): boolean {
  return allowedSet(task).has(weekday(date));
}

const DAY_MS = 86_400_000;

/** Liukuva väli: tehtävänä, kun edellisestä tekokerrasta on kulunut vähintään `days` päivää. */
function intervalStatus(task: Task, days: number, date: string, ctx: Context): TaskStatus {
  const logs = (ctx.doneByTask.get(task.id) ?? []).filter((l) => l.date <= date).sort((a, b) => b.date.localeCompare(a.date));
  const last = logs[0];
  const doneToday = last?.date === date;
  const prev = doneToday ? logs[1] : last;
  const since = prev ? Math.round((parseISODate(date).getTime() - parseISODate(prev.date).getTime()) / DAY_MS) : Infinity;
  const due = since >= days;
  const required = doneToday || due ? 1 : 0;
  const done = doneToday ? 1 : 0;
  return {
    task,
    periodStart: prev?.date ?? date,
    periodEnd: date,
    required,
    done,
    remaining: Math.max(0, required - done),
    doneToday,
    overdue: 0,
    remainingWorkDays: 99, // ei koskaan pakollinen
    remainingPreferredDays: 99,
    lastDone: ctx.doneByTask.get(task.id)?.[0],
    activePeriod: due || doneToday,
    daysSince: since,
  };
}
