import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Task, type TaskLog } from '../db/schema';
import type { Snapshot } from './context';
import { monthReports, reportKey, whatsAppUrl } from './reports';

const monthly = (id: string, siteId: string, p: Partial<Task> = {}): Task => ({
  id,
  siteId,
  name: id,
  frequency: { type: 'monthly', everyMonths: 1 },
  preferredDays: [],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'reschedule',
  estimateMin: 30,
  active: true,
  order: 0,
  ...p,
});
const done = (taskId: string, siteId: string, date: string): TaskLog => ({ id: `${taskId}-${date}`, date, taskId, siteId, segments: [], done: true });

const snap = (logs: TaskLog[], reports: Record<string, number> = {}): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites: [
    { id: 'ac', name: 'Valssikatu 2 A-C', order: 1, reportAs: 'Valssikatu 2' },
    { id: 'de', name: 'Valssikatu 2 D-E', order: 2, reportAs: 'Valssikatu 2' },
    { id: 'lp', name: 'Kaakelipolku 1', order: 3 },
  ],
  tasks: [
    monthly('kerho-ac', 'ac'),
    monthly('kerho-de', 'de'),
    // joka 2. kk joulu, helmi… → mukana joulukuussa, ei marraskuussa
    monthly('jakso-de', 'de', { frequency: { type: 'monthly', everyMonths: 2, anchorMonth: 12 } }),
    monthly('kerho-lp', 'lp'),
    { ...monthly('viikko-ac', 'ac'), frequency: { type: 'weekly', times: 1 } },
  ],
  logs,
  visits: [],
  days: [],
  extras: [],
  reports,
});

describe('kuukausityö-ilmoitus osoitteittain', () => {
  it('molempien talojen kuukausityöt (myös jaksottainen) ennen kuin osoite on valmis', () => {
    const [r] = monthReports(snap([done('kerho-ac', 'ac', '2026-12-03'), done('kerho-de', 'de', '2026-12-04')]), '2026-12-01', '2026-12-09');
    expect(r).toMatchObject({ address: 'Valssikatu 2', total: 3, done: 2, complete: false, text: 'Valssikatu 2 kuukausityöt' });
  });

  it('valmis, kun kaikki tehty; ilmoittamaton osoite ei näy (Kaakelipolku)', () => {
    const reps = monthReports(
      snap([done('kerho-ac', 'ac', '2026-12-03'), done('kerho-de', 'de', '2026-12-04'), done('jakso-de', 'de', '2026-12-08')]),
      '2026-12-01',
      '2026-12-09',
    );
    expect(reps.map((r) => r.address)).toEqual(['Valssikatu 2']);
    expect(reps[0].complete).toBe(true);
  });

  it('edellisen kuun ilmoitukseen kuukauden nimi; jaksottainen ei marraskuussa', () => {
    const [r] = monthReports(snap([done('kerho-ac', 'ac', '2026-11-20'), done('kerho-de', 'de', '2026-11-25')]), '2026-11-01', '2026-12-01');
    expect(r).toMatchObject({ total: 2, complete: true, text: 'Valssikatu 2 kuukausityöt marraskuu' });
  });

  it('ilmoitusmerkintä luetaan kuun ja osoitteen mukaan', () => {
    const [r] = monthReports(snap([], { [reportKey('2026-12-01', 'Valssikatu 2')]: 123 }), '2026-12-01', '2026-12-09');
    expect(r.reportedAt).toBe(123);
    expect(whatsAppUrl('Valssikatu 2 kuukausityöt')).toBe('https://wa.me/?text=Valssikatu%202%20kuukausity%C3%B6t');
  });
});
