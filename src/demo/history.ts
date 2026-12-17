// Demoversion keksityt kellotukset. Ensimmäisellä käynnistyksellä "eletään" edelliset viikot
// läpi päivä kerrallaan: suunnittelija tekee päivän ehdotuksen, ja ehdotus toteutetaan
// satunnaisilla (mutta toistettavilla) kestoilla. Näin Tänään-, Viikko- ja Tilastot-näkymissä
// on valmiiksi dataa, ja kestoarviot ovat oppineet jotain.
import { db, getSettings } from '../db/db';
import { type Pause, type Task, type TaskLog, type Visit, type WorkDay, isAddon, uid } from '../db/schema';
import { MIN, addDays, atTime, mondayOf, toISODate, weekday } from '../lib/dates';
import { holidayName } from '../lib/holidays';
import type { Snapshot } from '../scheduler/context';
import { planDay } from '../scheduler/planDay';

/** Montako täyttä viikkoa historiaa tehdään tätä viikkoa ennen */
const WEEKS = 6;
const FLAG = 'demoHistory';

/** Toistettava satunnaisluku (mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoHistory {
  days: WorkDay[];
  visits: Visit[];
  logs: TaskLog[];
}

/** Rakentaa historian annettua päivää edeltäville arkipäiville (puhdas funktio, testattava). */
export function buildDemoHistory(base: Snapshot, today: string, seed = 2026): DemoHistory {
  const rand = rng(seed);
  const between = (a: number, b: number) => a + (b - a) * rand();
  const snap: Snapshot = { ...base, logs: [], visits: [], days: [], extras: [] };

  // Jokaisella työllä on oma "todellinen" kesto, joka poikkeaa alkuarviosta; kerrat vaihtelevat sen ympärillä
  const pace = new Map<string, number>();
  const trueMin = (t: Task) => {
    if (!pace.has(t.id)) pace.set(t.id, between(0.75, 1.25));
    return Math.max(3, t.estimateMin * pace.get(t.id)! * between(0.85, 1.15));
  };
  const taskById = new Map(snap.tasks.map((t) => [t.id, t]));

  for (let date = addDays(mondayOf(today), -7 * WEEKS); date < today; date = addDays(date, 1)) {
    if (weekday(date) > 5 || holidayName(date)) continue;

    const start = atTime(date, '07:00') + Math.round(between(-8, 6)) * MIN;
    const day: WorkDay = { date, start, pauses: [] };
    snap.days.push(day);
    const plan = planDay(snap, date, start);

    // Kahvitauot ja lounas pidetään, kun niiden aika on ohitettu
    const pauses: { type: Pause['type']; at: number; min: number }[] = [
      { type: 'break', at: atTime(date, '09:00') + between(-15, 20) * MIN, min: Math.round(between(12, 17)) },
      { type: 'lunch', at: atTime(date, '11:00') + between(-10, 25) * MIN, min: Math.round(between(28, 35)) },
      { type: 'break', at: atTime(date, '13:30') + between(-15, 20) * MIN, min: Math.round(between(10, 16)) },
    ];
    let cursor = start;
    const takePauses = () => {
      while (pauses.length && pauses[0].at <= cursor) {
        const p = pauses.shift()!;
        day.pauses.push({ type: p.type, start: cursor, end: cursor + p.min * MIN });
        cursor += p.min * MIN;
      }
    };

    for (const stop of plan.stops) {
      if (!stop.siteId) continue;
      const items = stop.items.filter((i) => i.kind === 'task' && !i.done);
      if (!items.length) continue;
      takePauses();
      if (stop.travelMin > 0) cursor += Math.max(1, Math.round(stop.travelMin * between(0.8, 1.25))) * MIN;
      if (stop.window) cursor = Math.max(cursor, stop.window.start + Math.round(between(0, 10)) * MIN);
      const visit: Visit = { id: uid(), date, siteId: stop.siteId, start: cursor };
      // Saapuminen, tavaroiden haku yms. ("muu aika")
      cursor += Math.round(between(1, 5)) * MIN;
      for (const item of items) {
        const task = taskById.get(item.id);
        if (!task) continue;
        if (isAddon(task)) {
          // Lisätäppä kuitataan pohjatyön yhteydessä ilman omaa kelloa
          snap.logs.push({ id: uid(), date, taskId: task.id, siteId: stop.siteId, visitId: visit.id, segments: [], done: true, doneAt: cursor });
          continue;
        }
        takePauses();
        const end = cursor + Math.round(trueMin(task) * MIN);
        snap.logs.push({ id: uid(), date, taskId: task.id, siteId: stop.siteId, visitId: visit.id, segments: [{ start: cursor, end }], done: true, doneAt: end });
        cursor = end + Math.round(between(0, 2)) * MIN;
      }
      visit.end = cursor;
      snap.visits.push(visit);
    }
    takePauses();
    day.end = cursor + Math.round(between(2, 8)) * MIN;
  }
  return { days: snap.days, visits: snap.visits, logs: snap.logs };
}

/** Kirjoittaa historian tietokantaan kerran (tyhjään demoon). */
export async function seedDemoHistory(now = Date.now()): Promise<void> {
  if (await db.kv.get(FLAG)) return;
  const [settings, sites, tasks, logCount] = await Promise.all([getSettings(), db.sites.toArray(), db.tasks.toArray(), db.logs.count()]);
  if (logCount === 0 && tasks.length) {
    const h = buildDemoHistory({ settings, sites, tasks, logs: [], visits: [], days: [], extras: [] }, toISODate(new Date(now)));
    await db.transaction('rw', [db.days, db.visits, db.logs], async () => {
      await db.days.bulkPut(h.days);
      await db.visits.bulkAdd(h.visits);
      await db.logs.bulkAdd(h.logs);
    });
  }
  await db.kv.put({ key: FLAG, value: true });
}
