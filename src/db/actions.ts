// Kaikki tietokantaan kirjoittavat toiminnot.
import { MIN, addDays, toISODate } from '../lib/dates';
import { db, getSettings } from './db';
import type { DayStatus, ExtraTask, PauseType, Segment, Task, TaskLog, WorkDay } from './schema';
import { uid } from './schema';
import type { OrderItem, OrdersData } from '../scheduler/orders';
import { shiftStart } from './shiftStart';
import { clampDayStart } from './dayStart';

const today = () => toISODate(new Date());

async function getDay(date: string): Promise<WorkDay> {
  return (await db.days.get(date)) ?? { date, pauses: [] };
}

function closeSegments(segs: Segment[], at: number): Segment[] {
  return segs.map((s) => (s.end === undefined ? { ...s, end: Math.max(s.start, at) } : s));
}

const isRunning = (segs: Segment[]) => segs.some((s) => s.end === undefined);

/** Pysäyttää kaikki käynnissä olevat tehtäväkellot. */
async function stopAllRunning(now: number, exceptLogId?: string): Promise<void> {
  const since = addDays(today(), -3);
  const logs = await db.logs.where('date').aboveOrEqual(since).toArray();
  for (const l of logs) {
    if (l.id !== exceptLogId && isRunning(l.segments)) await db.logs.update(l.id, { segments: closeSegments(l.segments, now) });
  }
  const extras = await db.extras.filter((e) => isRunning(e.segments)).toArray();
  for (const e of extras) {
    if (e.id !== exceptLogId) await db.extras.update(e.id, { segments: closeSegments(e.segments, now) });
  }
}

/** Alle minuutin käynti, jolla ei ole kirjauksia, on vahinkopainallus (esim. "Aloita" kahdesti) */
const ACCIDENTAL_VISIT_MS = MIN;

/** Päättää käynnin; vahinkokäynti poistetaan kokonaan, ettei se sotke siirtymiä ja käyntiaikoja. */
async function finishVisit(id: string, start: number, now: number): Promise<boolean> {
  if (now - start < ACCIDENTAL_VISIT_MS) {
    const used = (await db.logs.where('visitId').equals(id).count()) + (await db.extras.filter((e) => e.visitId === id).count());
    if (used === 0) {
      await db.visits.delete(id);
      return true;
    }
  }
  await db.visits.update(id, { end: Math.max(start, now) });
  return false;
}

async function closeVisits(now: number, exceptSiteId?: string): Promise<void> {
  const open = await db.visits.filter((v) => v.end === undefined).toArray();
  for (const v of open) {
    if (v.siteId === exceptSiteId) continue;
    const logs = await db.logs.where('visitId').equals(v.id).toArray();
    for (const l of logs) if (isRunning(l.segments)) await db.logs.update(l.id, { segments: closeSegments(l.segments, now) });
    await finishVisit(v.id, v.start, now);
  }
}

// --- Työpäivä ---

/** Aloittaa (tai jatkaa) työpäivän. `at` = aloitusaika, jos päivä alkoi jo aiemmin kuin nyt. */
export async function startDay(date: string, now = Date.now(), at?: number): Promise<number> {
  const day = await getDay(date);
  if (day.end) {
    // Jatka päättynyttä päivää: väli lasketaan poissaoloksi
    day.pauses.push({ type: 'away', start: day.end, end: now });
    delete day.end;
  }
  if (!day.start) day.start = at === undefined ? now : clampDayStart(await dayData(date, day), date, at, now);
  await db.days.put(day);
  return day.start;
}

async function dayData(date: string, day: WorkDay) {
  return {
    day,
    visits: await db.visits.where('date').equals(date).toArray(),
    logs: await db.logs.where('date').equals(date).toArray(),
    extras: await db.extras.toArray(),
  };
}

/** Asettaa jo aloitetun työpäivän alun kellonaikana. Palauttaa asetetun ajan (rajattuna). */
export async function setDayStart(date: string, at: number, now = Date.now()): Promise<number | undefined> {
  const day = await db.days.get(date);
  if (!day?.start) return undefined;
  const start = clampDayStart(await dayData(date, day), date, at, now);
  await db.days.put({ ...day, start });
  return start;
}

export async function endDay(date: string, now = Date.now()): Promise<void> {
  await stopAllRunning(now);
  await closeVisits(now);
  const day = await getDay(date);
  day.pauses = day.pauses.map((p) => (p.end === undefined ? { ...p, end: now } : p));
  day.end = now;
  await db.days.put(day);
}

export async function startPause(date: string, type: PauseType, now = Date.now()): Promise<void> {
  await stopAllRunning(now);
  const day = await getDay(date);
  if (!day.start) day.start = now;
  day.pauses = day.pauses.map((p) => (p.end === undefined ? { ...p, end: now } : p));
  day.pauses.push({ type, start: now });
  await db.days.put(day);
}

export async function endPause(date: string, now = Date.now()): Promise<void> {
  const day = await getDay(date);
  day.pauses = day.pauses.map((p) => (p.end === undefined ? { ...p, end: now } : p));
  await db.days.put(day);
}

export async function setDayStatus(date: string, status: DayStatus | undefined): Promise<void> {
  const day = await getDay(date);
  if (status) day.status = status;
  else delete day.status;
  await db.days.put(day);
}

/** Sulkee aiemmat auki jääneet päivät työajan päättymiseen. */
export async function closeStaleDays(): Promise<void> {
  const settings = await getSettings();
  const [sh, sm] = settings.workStart.split(':').map(Number);
  const [eh, em] = settings.workEnd.split(':').map(Number);
  const span = eh * 60 + em - (sh * 60 + sm);
  const stale = await db.days.where('date').below(today()).filter((d) => !!d.start && !d.end).toArray();
  for (const d of stale) {
    const away = d.pauses.filter((p) => p.type === 'away' && p.end).reduce((s, p) => s + (p.end! - p.start), 0);
    const end = d.start! + span * MIN + away;
    const logs = await db.logs.where('date').equals(d.date).toArray();
    for (const l of logs) if (isRunning(l.segments)) await db.logs.update(l.id, { segments: closeSegments(l.segments, end) });
    const visits = await db.visits.where('date').equals(d.date).toArray();
    for (const v of visits) if (v.end === undefined) await db.visits.update(v.id, { end: Math.max(v.start, end) });
    d.pauses = d.pauses.map((p) => (p.end === undefined ? { ...p, end: Math.max(p.start, end) } : p));
    d.end = end;
    await db.days.put(d);
  }
}

// --- Käynnit ---

export async function startVisit(date: string, siteId: string, now = Date.now()): Promise<string> {
  const open = await db.visits.filter((v) => v.end === undefined && v.siteId === siteId && v.date === date).first();
  if (open) return open.id;
  await stopAllRunning(now);
  await closeVisits(now);
  const day = await getDay(date);
  if (!day.start) {
    day.start = now;
    await db.days.put(day);
  }
  const id = uid();
  await db.visits.add({ id, date, siteId, start: now });
  return id;
}

/** Palauttaa true, jos käynti oli vahinkokäynti ja poistettiin. */
export async function endVisit(visitId: string, now = Date.now()): Promise<boolean> {
  await stopAllRunning(now);
  const v = await db.visits.get(visitId);
  return v !== undefined && v.end === undefined && (await finishVisit(v.id, v.start, now));
}

// --- Tehtävät ---

async function todaysLog(date: string, taskId: string): Promise<TaskLog | undefined> {
  return db.logs.where('date').equals(date).filter((l) => l.taskId === taskId).first();
}

/** Napautus tehtävään: käynnistää sen kellon (ja pysäyttää muut), tai pysäyttää, jos jo käynnissä. */
export async function toggleTask(date: string, task: Task, now = Date.now()): Promise<void> {
  const log = await todaysLog(date, task.id);
  if (log && isRunning(log.segments)) {
    await db.logs.update(log.id, { segments: closeSegments(log.segments, now) });
    return;
  }
  const visitId = await startVisit(date, task.siteId, now);
  await stopAllRunning(now);
  await endPause(date, now);
  if (log) {
    await db.logs.update(log.id, { segments: [...log.segments, { start: now }], visitId: log.visitId ?? visitId });
  } else {
    await db.logs.add({
      id: uid(),
      date,
      taskId: task.id,
      siteId: task.siteId,
      visitId,
      segments: [{ start: now }],
      done: false,
    });
  }
}

/**
 * Siirtää käynnissä olevan työn aloitusta (−1 min / +1 min). Juuri päättynyt edellinen työ, tauko
 * tai samalla alkanut käynti siirtyy mukana, ettei sama aika laskeudu kahdelle.
 * Palauttaa uuden alun tai undefined, jos mikään ei muuttunut.
 */
export async function shiftTaskStart(date: string, logId: string, deltaMin: number, now = Date.now()): Promise<number | undefined> {
  return db.transaction('rw', [db.logs, db.extras, db.visits, db.days], async () => {
    const data = {
      logs: await db.logs.where('date').equals(date).toArray(),
      extras: await db.extras.filter((e) => e.segments.length > 0).toArray(),
      visits: await db.visits.where('date').equals(date).toArray(),
      day: await db.days.get(date),
    };
    const r = shiftStart(data, logId, deltaMin, now);
    if (!r) return undefined;
    await db.logs.bulkPut(r.logs);
    if (r.extras.length) await db.extras.bulkPut(r.extras);
    if (r.visits.length) await db.visits.bulkPut(r.visits);
    if (r.day) await db.days.put(r.day);
    return r.start;
  });
}

/** Käynnistää työn kellon ja siirtää alkua heti `offsetMin` minuuttia (≤ 0). Palauttaa todellisen alun. */
export async function startTaskAt(date: string, task: Task, offsetMin: number, now = Date.now()): Promise<number> {
  const log = await todaysLog(date, task.id);
  if (!log || !isRunning(log.segments)) await toggleTask(date, task, now);
  if (offsetMin === 0) return now;
  const id = (await todaysLog(date, task.id))!.id;
  return (await shiftTaskStart(date, id, offsetMin, now)) ?? now;
}

export async function markDone(date: string, task: Task, now = Date.now()): Promise<void> {
  const log = await todaysLog(date, task.id);
  if (log) {
    await db.logs.update(log.id, { segments: closeSegments(log.segments, now), done: true, doneAt: now });
    return;
  }
  const visit = await db.visits.filter((v) => v.end === undefined && v.siteId === task.siteId && v.date === date).first();
  await db.logs.add({
    id: uid(),
    date,
    taskId: task.id,
    siteId: task.siteId,
    visitId: visit?.id,
    segments: [],
    done: true,
    doneAt: now,
  });
}

/** Pikakuittaus mille tahansa päivälle (esim. Viikko-näkymästä). */
export async function quickMark(date: string, task: Task): Promise<void> {
  const existing = await todaysLog(date, task.id);
  if (existing) {
    await db.logs.update(existing.id, { done: true, doneAt: existing.doneAt ?? Date.now() });
    return;
  }
  const isToday = date === today();
  await db.logs.add({
    id: uid(),
    date,
    taskId: task.id,
    siteId: task.siteId,
    segments: [],
    done: true,
    doneAt: isToday ? Date.now() : new Date(date + 'T12:00:00').getTime(),
  });
}

/** Kumoa kuittaus: kellotettu kirjaus palautuu keskeneräiseksi, pelkkä kuittaus poistetaan. */
export async function undoDone(logId: string): Promise<void> {
  const log = await db.logs.get(logId);
  if (!log) return;
  if (log.segments.length) await db.logs.update(logId, { done: false, doneAt: undefined });
  else await db.logs.delete(logId);
}

export async function deleteLog(logId: string): Promise<void> {
  await db.logs.delete(logId);
}

/**
 * Poistaa vahingossa aloitetun kellotuksen kokonaan: työ palaa tekemättömäksi. Jos käynti alkoi
 * tämän työn mukana eikä sillä ole muita kirjauksia, käyntikin poistetaan, ettei se sotke käyntiaikoja.
 */
export async function deleteTaskTiming(logId: string): Promise<void> {
  await db.transaction('rw', [db.logs, db.extras, db.visits], async () => {
    const log = await db.logs.get(logId);
    if (!log) return;
    await db.logs.delete(logId);
    if (!log.visitId) return;
    const visit = await db.visits.get(log.visitId);
    const first = log.segments.length ? Math.min(...log.segments.map((s) => s.start)) : undefined;
    if (!visit || first === undefined || visit.start < first - MIN) return;
    const used = (await db.logs.where('visitId').equals(visit.id).count()) + (await db.extras.filter((e) => e.visitId === visit.id).count());
    if (used === 0) await db.visits.delete(visit.id);
  });
}

// --- Lisätyöt ---

export async function addExtra(e: Omit<ExtraTask, 'id' | 'segments' | 'done'>): Promise<void> {
  await db.extras.add({ ...e, id: uid(), segments: [], done: false });
}

export async function toggleExtra(date: string, id: string, now = Date.now()): Promise<void> {
  const e = await db.extras.get(id);
  if (!e) return;
  if (isRunning(e.segments)) {
    await db.extras.update(id, { segments: closeSegments(e.segments, now) });
    return;
  }
  let visitId = e.visitId;
  if (e.siteId) visitId = await startVisit(date, e.siteId, now);
  await stopAllRunning(now);
  await endPause(date, now);
  await db.extras.update(id, { segments: [...e.segments, { start: now }], visitId });
}

export async function markExtraDone(id: string, done: boolean, now = Date.now()): Promise<void> {
  const e = await db.extras.get(id);
  if (!e) return;
  await db.extras.update(id, { segments: closeSegments(e.segments, now), done, doneAt: done ? now : undefined });
}

export async function deleteExtra(id: string): Promise<void> {
  await db.extras.delete(id);
}

// --- Kuukausityö-ilmoitukset ---

/** Merkitse osoitteen kuukausityöt ilmoitetuiksi (tai peru merkintä). */
export async function setReported(key: string, reported: boolean): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const reports = { ...((await db.kv.get('reports'))?.value as Record<string, number> | undefined) };
    if (reported) reports[key] = Date.now();
    else delete reports[key];
    await db.kv.put({ key: 'reports', value: reports });
  });
}

// --- Varmuuskopio ---

// --- Tilauslista (kv 'orders') ---

async function updateOrders(fn: (items: OrderItem[]) => OrderItem[]): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const data = (await db.kv.get('orders'))?.value as OrdersData | undefined;
    await db.kv.put({ key: 'orders', value: { items: fn(data?.items ?? []) } satisfies OrdersData });
  });
}

export async function addOrder(siteId: string | null, text: string, now = Date.now()): Promise<void> {
  const t = text.trim();
  if (!t) return;
  await updateOrders((items) => [...items, { id: uid(), siteId, text: t, createdAt: now }]);
}

export async function deleteOrder(id: string): Promise<void> {
  await updateOrders((items) => items.filter((i) => i.id !== id));
}

/** Merkitse avoimet tilaukset lähetetyiksi (lista tyhjenee); palauttaa lähetysajan kumoamista varten. */
export async function markOrdersSent(ids: string[], now = Date.now()): Promise<number> {
  const set = new Set(ids);
  // Yli vuoden vanhat lähetetyt pois, ettei lista kasva loputtomasti (pikavalinnat säilyvät vuoden ajalta)
  const cutoff = now - 366 * 24 * 3_600_000;
  await updateOrders((items) => items.filter((i) => !i.sentAt || i.sentAt > cutoff).map((i) => (set.has(i.id) ? { ...i, sentAt: now } : i)));
  return now;
}

/** Kumoa lähetys: saman lähetyskerran tilaukset palaavat avoimiksi. */
export async function undoOrdersSent(sentAt: number): Promise<void> {
  await updateOrders((items) => items.map((i) => (i.sentAt === sentAt ? { ...i, sentAt: undefined } : i)));
}

const TABLES = ['sites', 'tasks', 'days', 'visits', 'logs', 'extras', 'kv'] as const;

export async function exportBackup(): Promise<string> {
  const data: Record<string, unknown[]> = {};
  for (const t of TABLES) data[t] = await db.table(t).toArray();
  return JSON.stringify({ app: 'siivoushommat', version: 1, exportedAt: new Date().toISOString(), data }, null, 1);
}

export async function importBackup(json: string): Promise<void> {
  const parsed = JSON.parse(json);
  if (parsed?.app !== 'siivoushommat' || !parsed.data) throw new Error('Tiedosto ei ole Siivoushommat-varmuuskopio');
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      await db.table(t).clear();
      if (Array.isArray(parsed.data[t])) await db.table(t).bulkAdd(parsed.data[t]);
    }
  });
}
