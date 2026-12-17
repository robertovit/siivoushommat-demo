import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { setDayStart, startDay, startVisit } from './actions';
import { clampDayStart, dayStartBounds, type DayStartData } from './dayStart';
import { atTime } from '../lib/dates';

const D = '2026-12-15';
const at = (hhmm: string) => atTime(D, hhmm);

describe('dayStartBounds (puhdas)', () => {
  const data = (): DayStartData => ({
    day: { date: D, start: at('07:20'), pauses: [{ type: 'break', start: at('09:00'), end: at('09:10') }] },
    visits: [{ id: 'v', date: D, siteId: 'L', start: at('07:30') }],
    logs: [{ id: 'l', date: D, taskId: 't', siteId: 'L', visitId: 'v', segments: [{ start: at('07:32') }], done: false }],
    extras: [],
  });

  it('viimeistään ensimmäinen kirjaus, aikaisintaan klo 0', () => {
    expect(dayStartBounds(data(), D, at('10:00'))).toEqual({ min: at('00:00'), max: at('07:30') });
  });

  it('ilman kirjauksia raja on nyt', () => {
    expect(dayStartBounds({ visits: [], logs: [], extras: [] }, D, at('07:22')).max).toBe(at('07:22'));
  });

  it('aiemman aloituksen voi asettaa, myöhempi rajataan', () => {
    expect(clampDayStart(data(), D, at('07:05'), at('10:00'))).toBe(at('07:05'));
    expect(clampDayStart(data(), D, at('08:00'), at('10:00'))).toBe(at('07:30'));
  });

  it('eilisen kirjaukset eivät rajaa', () => {
    const d = data();
    d.visits = [{ id: 'x', date: '2026-12-14', siteId: 'L', start: at('06:00') - 86_400_000 }];
    d.logs = [];
    d.day!.pauses = [];
    expect(dayStartBounds(d, D, at('10:00')).max).toBe(at('10:00'));
  });
});

describe('aloitusaika tietokannassa', () => {
  beforeEach(async () => {
    await db.days.clear();
    await db.visits.clear();
    await db.logs.clear();
    await db.extras.clear();
  });

  it('Aloita työpäivä aiemmalla kellonajalla', async () => {
    const s = await startDay(D, at('07:17'), at('07:00'));
    expect(s).toBe(at('07:00'));
    expect((await db.days.get(D))!.start).toBe(at('07:00'));
  });

  it('tulevaisuuteen ei voi aloittaa', async () => {
    expect(await startDay(D, at('07:17'), at('07:40'))).toBe(at('07:17'));
  });

  it('jo aloitetun päivän alkua voi korjata, mutta ei käynnin alun yli', async () => {
    await startDay(D, at('07:17'));
    await startVisit(D, 'L', at('07:25'));
    expect(await setDayStart(D, at('07:02'), at('08:00'))).toBe(at('07:02'));
    expect(await setDayStart(D, at('07:40'), at('08:00'))).toBe(at('07:25'));
    expect((await db.days.get(D))!.start).toBe(at('07:25'));
  });

  it('aloittamattomalle päivälle ei tehdä mitään', async () => {
    expect(await setDayStart(D, at('07:00'), at('08:00'))).toBeUndefined();
    expect(await db.days.get(D)).toBeUndefined();
  });
});
