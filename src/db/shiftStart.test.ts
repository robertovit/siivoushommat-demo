import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { markDone, shiftTaskStart, startPause, startTaskAt, startVisit, toggleTask } from './actions';
import type { Task } from './schema';
import { previewStart, shiftInfo, shiftStart, type ShiftData } from './shiftStart';

const MIN = 60_000;
const D = '2026-12-14';
const at = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00Z`).getTime();

const mkTask = (id: string, siteId = 'L'): Task => ({
  id,
  siteId,
  name: id,
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'reschedule',
  estimateMin: 10,
  active: true,
  order: 0,
});

describe('shiftStart (puhdas)', () => {
  const base = (): ShiftData => ({
    logs: [
      { id: 'aula', date: D, taskId: 'aula', siteId: 'L', visitId: 'v', segments: [{ start: at('11:52'), end: at('12:05') }], done: true, doneAt: at('12:05') },
      { id: 'porras', date: D, taskId: 'porras', siteId: 'L', visitId: 'v', segments: [{ start: at('12:05') + 10_000 }], done: false },
    ],
    extras: [],
    visits: [{ id: 'v', date: D, siteId: 'L', start: at('10:19') }],
    day: { date: D, start: at('07:00'), pauses: [] },
  });

  it('juuri kuitattu edellinen työ päättyy samaan hetkeen kuin uusi alkaa', () => {
    const r = shiftStart(base(), 'porras', -5, at('12:08'))!;
    expect(r.start).toBe(at('12:05') + 10_000 - 5 * MIN);
    const aula = r.logs.find((l) => l.id === 'aula')!;
    expect(aula.segments[0].end).toBe(r.start);
    expect(aula.doneAt).toBe(r.start);
    expect(r.visits).toEqual([]);
  });

  it('edellisestä työstä jää vähintään minuutti', () => {
    const info = shiftInfo(base(), 'porras', at('12:08'))!;
    expect(info.min).toBe(at('11:53'));
    expect(shiftStart(base(), 'porras', -60, at('12:08'))!.start).toBe(at('11:53'));
  });

  it('ei mene nykyhetken yli eikä tee mitään, jos kello ei käy', () => {
    expect(shiftStart(base(), 'porras', 10, at('12:08'))!.start).toBe(at('12:08'));
    expect(shiftStart(base(), 'aula', -1, at('12:08'))).toBeUndefined();
  });

  it('aiemmin päättynyt työ on raja eikä siirry', () => {
    const d = base();
    d.logs[0].segments[0].end = at('12:00');
    d.logs[0].doneAt = at('12:00');
    const r = shiftStart(d, 'porras', -10, at('12:08'))!;
    expect(r.start).toBe(at('12:00'));
    expect(r.logs.map((l) => l.id)).toEqual(['porras']);
  });

  it('käynnin alku on raja, kun käynti alkoi aiemmin', () => {
    const d = base();
    d.logs = [d.logs[1]];
    d.visits[0].start = at('12:03');
    expect(shiftStart(d, 'porras', -5, at('12:08'))!.start).toBe(at('12:03'));
  });
});

describe('shiftTaskStart (tietokanta)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('kellon vaihto toiseen työhön: edellisen loppu siirtyy mukana', async () => {
    const aula = mkTask('aula');
    const porras = mkTask('porras');
    await toggleTask(D, aula, at('11:52'));
    await toggleTask(D, porras, at('12:05'));
    const to = await shiftTaskStart(D, (await db.logs.where('taskId').equals('porras').first())!.id, -3, at('12:08'));
    expect(to).toBe(at('12:02'));
    expect((await db.logs.where('taskId').equals('aula').first())!.segments[0].end).toBe(at('12:02'));
    expect((await db.logs.where('taskId').equals('porras').first())!.segments[0].start).toBe(at('12:02'));
  });

  it('kohteeseen saavuttaessa suoraan käynnistetty kello siirtää käynnin ja päivän alun', async () => {
    await toggleTask(D, mkTask('aula'), at('07:10'));
    const id = (await db.logs.toArray())[0].id;
    await shiftTaskStart(D, id, -4, at('07:12'));
    expect((await db.visits.toArray())[0].start).toBe(at('07:06'));
    expect((await db.days.get(D))!.start).toBe(at('07:06'));
  });

  it('edellisen kohteen käynti päättyy mukana', async () => {
    await startVisit(D, 'A', at('09:00'));
    await toggleTask(D, mkTask('aula', 'B'), at('10:00'));
    const id = (await db.logs.toArray())[0].id;
    await shiftTaskStart(D, id, -2, at('10:01'));
    const visits = await db.visits.orderBy('id').toArray();
    const a = visits.find((v) => v.siteId === 'A')!;
    const b = visits.find((v) => v.siteId === 'B')!;
    expect(a.end).toBe(at('09:58'));
    expect(b.start).toBe(at('09:58'));
  });

  it('tauolta palatessa unohtunut kello lyhentää taukoa', async () => {
    await startVisit(D, 'L', at('09:00'));
    await startPause(D, 'break', at('09:30'));
    await toggleTask(D, mkTask('aula'), at('09:50'));
    const id = (await db.logs.toArray())[0].id;
    await shiftTaskStart(D, id, -5, at('09:52'));
    expect((await db.days.get(D))!.pauses[0].end).toBe(at('09:45'));
  });

  it('kuitattu työ ja heti perään käynnistetty kello', async () => {
    const aula = mkTask('aula');
    await toggleTask(D, aula, at('11:52'));
    await markDone(D, aula, at('12:05'));
    await toggleTask(D, mkTask('porras'), at('12:05') + 20_000);
    const id = (await db.logs.where('taskId').equals('porras').first())!.id;
    await shiftTaskStart(D, id, -1, at('12:07'));
    const a = (await db.logs.where('taskId').equals('aula').first())!;
    expect(a.segments[0].end).toBe(at('12:04') + 20_000);
    expect(a.done).toBe(true);
  });
});

describe('aloitus ennen käynnistystä', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  const snapData = async () => ({
    logs: await db.logs.where('date').equals(D).toArray(),
    extras: await db.extras.toArray(),
    visits: await db.visits.where('date').equals(D).toArray(),
    day: await db.days.get(D),
  });

  it('esikatselu kertoo rajan: käynnissä oleva työ pysähtyy ja siitä jää minuutti', async () => {
    await toggleTask(D, mkTask('aula'), at('11:52'));
    const info = previewStart(await snapData(), mkTask('porras'), D, at('12:05'));
    expect(info.min).toBe(at('11:53'));
    expect(info.linkedLogs).toHaveLength(1);
    expect(info.visitLinked).toBe(false);
  });

  it('esikatselu uudessa kohteessa: edellisen kohteen käynti päättyy mukana', async () => {
    await startVisit(D, 'A', at('09:00'));
    const info = previewStart(await snapData(), mkTask('aula', 'B'), D, at('10:00'));
    expect(info.visitLinked).toBe(true);
    expect(info.min).toBe(at('09:01'));
  });

  it('startTaskAt käynnistää ja siirtää alun, edellinen työ päättyy samaan hetkeen', async () => {
    await toggleTask(D, mkTask('aula'), at('11:52'));
    const to = await startTaskAt(D, mkTask('porras'), -5, at('12:05'));
    expect(to).toBe(at('12:00'));
    expect((await db.logs.where('taskId').equals('aula').first())!.segments[0].end).toBe(at('12:00'));
    expect((await db.logs.where('taskId').equals('porras').first())!.segments[0].start).toBe(at('12:00'));
  });
});
