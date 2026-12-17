import type { Task, Weekday } from '../db/schema';

/** Kohteen työmäärä Kohteet-listaa varten (keskimääräinen, ei tietyn viikon tilanne). */
export interface SiteLoad {
  /** Käytössä olevat työt */
  taskCount: number;
  /** Viikkotyöt minuutteina viikossa (joka 2. vk -työ puolikkaana) */
  weeklyMin: number;
  /** Kuukausityöt ja liukuvan välin työt minuutteina kuukaudessa (joka 2. kk -työ puolikkaana) */
  monthlyMin: number;
  /** Päivät, joina kohteessa tavallisesti käydään (töiden tavalliset päivät yhteensä) */
  visitDays: Weekday[];
}

/** Keskimääräinen kuukausi viikkoina ja päivinä */
const DAYS_PER_MONTH = 30.4;

export function siteLoad(tasks: Task[], typical: (taskId: string) => number): SiteLoad {
  const active = tasks.filter((t) => t.active);
  let weeklyMin = 0;
  let monthlyMin = 0;
  const days = new Set<Weekday>();
  for (const t of active) {
    const f = t.frequency;
    const min = typical(t.id);
    if (f.type === 'weekly') weeklyMin += (min * f.times) / (f.everyWeeks ?? 1);
    else if (f.type === 'monthly') monthlyMin += min / f.everyMonths;
    else monthlyMin += (min * DAYS_PER_MONTH) / f.days;
    for (const d of t.preferredDays) days.add(d);
  }
  return {
    taskCount: active.length,
    weeklyMin: Math.round(weeklyMin),
    monthlyMin: Math.round(monthlyMin),
    visitDays: [...days].sort(),
  };
}

/** Kohteen työt näyttöjärjestyksessä: pohjatyö ja sen lisätäpät peräkkäin. */
export function groupSiteTasks(tasks: Task[]): { weekly: TaskGroup[]; monthly: TaskGroup[] } {
  const sorted = [...tasks].sort((a, b) => a.order - b.order);
  const ids = new Set(sorted.map((t) => t.id));
  const addonsOf = new Map<string, Task[]>();
  for (const t of sorted) {
    if (t.linkedTaskId && ids.has(t.linkedTaskId)) addonsOf.set(t.linkedTaskId, [...(addonsOf.get(t.linkedTaskId) ?? []), t]);
  }
  const weekly: TaskGroup[] = [];
  const monthly: TaskGroup[] = [];
  for (const t of sorted) {
    if (t.linkedTaskId && ids.has(t.linkedTaskId)) continue;
    const group = { task: t, addons: addonsOf.get(t.id) ?? [] };
    (t.frequency.type === 'weekly' ? weekly : monthly).push(group);
  }
  return { weekly, monthly };
}

export interface TaskGroup {
  task: Task;
  /** Pohjatyön yhteydessä tehtävät työt (plus, jaksottainen pesula) */
  addons: Task[];
}
