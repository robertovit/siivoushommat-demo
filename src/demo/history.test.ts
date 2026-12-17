import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { SEED_SITES } from '../data/seed';
import { db } from '../db/db';
import { buildSeed, seedIfEmpty } from '../db/seed';
import { DEFAULT_SETTINGS } from '../db/schema';
import { weekday } from '../lib/dates';
import { buildDemoHistory, seedDemoHistory } from './history';

describe('demon keksityt kellotukset', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('täyttää edelliset viikot arkipäivinä, ei tätä päivää', () => {
    const { sites, tasks } = buildSeed(SEED_SITES);
    const h = buildDemoHistory({ settings: DEFAULT_SETTINGS, sites, tasks, logs: [], visits: [], days: [], extras: [] }, '2026-12-16');
    expect(h.days.length).toBeGreaterThan(25);
    expect(h.days.every((d) => d.date < '2026-12-16' && weekday(d.date) <= 5 && d.start && d.end && d.end > d.start)).toBe(true);
    expect(h.logs.length).toBeGreaterThan(200);
    expect(h.logs.every((l) => l.done && l.segments.every((s) => s.end !== undefined && s.end > s.start))).toBe(true);
    // Jokainen kohde on käyty
    expect(new Set(h.visits.map((v) => v.siteId)).size).toBe(sites.length);
  });

  it('kirjoitetaan kerran tyhjään tietokantaan', async () => {
    await seedIfEmpty();
    await seedDemoHistory(new Date('2026-12-16T12:00:00').getTime());
    const n = await db.logs.count();
    expect(n).toBeGreaterThan(0);
    await seedDemoHistory(new Date('2026-12-17T12:00:00').getTime());
    expect(await db.logs.count()).toBe(n);
  });
});
