import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { deleteTaskTiming, endVisit, startVisit, toggleTask } from './actions';
import type { Task } from './schema';

const D = '2026-12-09';
const T0 = new Date('2026-12-09T12:00:00Z').getTime();
const task: Task = {
  id: 'aula',
  siteId: 'A',
  name: 'Aula',
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'reschedule',
  estimateMin: 10,
  active: true,
  order: 0,
};

describe('vahinkokäynnit', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('alle minuutin tyhjä käynti poistuu, kun seuraava käynti alkaa tai käynti lopetetaan', async () => {
    const a = await startVisit(D, 'A', T0);
    await startVisit(D, 'B', T0 + 20_000);
    expect(await db.visits.get(a)).toBeUndefined();
    const b = (await db.visits.toArray())[0].id;
    expect(await endVisit(b, T0 + 50_000)).toBe(true);
    expect(await db.visits.count()).toBe(0);
  });

  it('lyhytkin käynti säilyy, jos sillä on kirjaus; pidempi tyhjä käynti säilyy', async () => {
    await toggleTask(D, task, T0);
    const a = (await db.visits.toArray())[0].id;
    await startVisit(D, 'B', T0 + 30_000);
    expect((await db.visits.get(a))?.end).toBe(T0 + 30_000);
    const b = (await db.visits.filter((v) => v.siteId === 'B').first())!.id;
    await endVisit(b, T0 + 30_000 + 5 * 60_000);
    expect((await db.visits.get(b))?.end).toBe(T0 + 30_000 + 5 * 60_000);
  });
});

describe('kellotuksen poisto', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  const other: Task = { ...task, id: 'pesula', name: 'Pesula' };

  it('poistaa kirjauksen ja työn mukana alkaneen tyhjän käynnin', async () => {
    await toggleTask(D, task, T0);
    await toggleTask(D, task, T0 + 5 * 60_000);
    const log = (await db.logs.toArray())[0];
    await deleteTaskTiming(log.id);
    expect(await db.logs.count()).toBe(0);
    expect(await db.visits.count()).toBe(0);
  });

  it('käynti säilyy, jos sillä on muita kirjauksia', async () => {
    await toggleTask(D, task, T0);
    await toggleTask(D, other, T0 + 5 * 60_000);
    const log = (await db.logs.filter((l) => l.taskId === 'pesula').first())!;
    await deleteTaskTiming(log.id);
    expect(await db.logs.count()).toBe(1);
    expect(await db.visits.count()).toBe(1);
  });

  it('aiemmin aloitettu käynti säilyy, vaikka siinä ei olisi muuta', async () => {
    await startVisit(D, 'A', T0);
    await toggleTask(D, task, T0 + 10 * 60_000);
    const log = (await db.logs.toArray())[0];
    await deleteTaskTiming(log.id);
    expect(await db.logs.count()).toBe(0);
    expect(await db.visits.count()).toBe(1);
  });
});
