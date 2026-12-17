import { describe, expect, it } from 'vitest';
import type { Task } from '../db/schema';
import { groupSiteTasks, siteLoad } from './siteLoad';

const base: Omit<Task, 'id' | 'name' | 'frequency'> = {
  siteId: 's',
  preferredDays: [],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'reschedule',
  estimateMin: 10,
  active: true,
  order: 0,
};
const task = (id: string, frequency: Task['frequency'], extra: Partial<Task> = {}): Task => ({ ...base, id, name: id, frequency, ...extra });

describe('siteLoad', () => {
  const tasks = [
    task('aula', { type: 'weekly', times: 3 }, { preferredDays: [1, 3, 5], order: 0 }),
    task('porras', { type: 'weekly', times: 2 }, { preferredDays: [1, 3], order: 1 }),
    task('kaytavat', { type: 'weekly', times: 1, everyWeeks: 2 }, { order: 2 }),
    task('kerho', { type: 'monthly', everyMonths: 1 }, { order: 3 }),
    task('jaks', { type: 'monthly', everyMonths: 2 }, { linkedTaskId: 'porras', order: 4 }),
    task('plus', { type: 'interval', days: 30 }, { linkedTaskId: 'porras', order: 5 }),
    task('vanha', { type: 'weekly', times: 1 }, { active: false, order: 6 }),
  ];
  const typical = (id: string) => ({ aula: 20, porras: 60, kaytavat: 30, kerho: 30, jaks: 30, plus: 30, vanha: 99 })[id] ?? 0;

  it('laskee viikon ja kuukauden työmäärän ja käyntipäivät', () => {
    const l = siteLoad(tasks, typical);
    expect(l.taskCount).toBe(6);
    expect(l.weeklyMin).toBe(3 * 20 + 2 * 60 + 15);
    expect(l.monthlyMin).toBe(Math.round(30 + 15 + (30 * 30.4) / 30));
    expect(l.visitDays).toEqual([1, 3, 5]);
  });

  it('ryhmittelee lisätäpät pohjatyön alle', () => {
    const g = groupSiteTasks(tasks);
    expect(g.weekly.map((x) => x.task.id)).toEqual(['aula', 'porras', 'kaytavat', 'vanha']);
    expect(g.weekly[1].addons.map((t) => t.id)).toEqual(['jaks', 'plus']);
    expect(g.monthly.map((x) => x.task.id)).toEqual(['kerho']);
  });
});
