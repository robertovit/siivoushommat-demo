import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { SEED_SITES } from '../data/seed';
import { db } from './db';
import { buildSeed, replaceExampleSites, seedIfEmpty } from './seed';

describe('kohdelistan vaihto', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('kaikki kohteet ja linkitykset jäsentyvät', () => {
    const { sites, tasks } = buildSeed(SEED_SITES);
    expect(sites).toHaveLength(11);
    const ins = sites.find((s) => s.name === 'Sorvarinkatu 66')!;
    const insTasks = tasks.filter((t) => t.siteId === ins.id);
    expect(insTasks.every((t) => t.allowedDays.every((d) => d === 2 || d === 4))).toBe(true);
    // jokainen linkitetty työ löytää pohjatyönsä
    for (const t of tasks.filter((t) => t.linkedTaskId)) {
      const base = tasks.find((b) => b.id === t.linkedTaskId);
      expect(base?.siteId).toBe(t.siteId);
    }
    expect(tasks.filter((t) => t.name === 'Porrasaskelmat (plus)' && !t.linkedTaskId)).toHaveLength(0);
  });

  it('esimerkkikohteet vaihtuvat oikeaan listaan ja kokeilukirjaukset poistuvat', async () => {
    await db.kv.put({ key: 'seeded', value: true });
    await db.sites.bulkAdd([
      { id: 'e1', name: 'Esimerkkikatu 5', order: 1 },
      { id: 'e2', name: 'Mallitie 12', order: 2 },
    ]);
    await db.logs.add({ id: 'l1', date: '2026-12-04', taskId: 'x', siteId: 'e1', segments: [], done: true });
    await db.visits.add({ id: 'v1', date: '2026-12-04', siteId: 'e1', start: 1 });
    await seedIfEmpty();
    const names = (await db.sites.toArray()).map((s) => s.name);
    expect(names).toContain('Kaakelipolku 1');
    expect(names).not.toContain('Esimerkkikatu 5');
    expect(await db.logs.count()).toBe(0);
    expect(await db.visits.count()).toBe(0);
  });

  it('omia kohteita ei korvata', async () => {
    await db.kv.put({ key: 'seeded', value: true });
    await db.sites.add({ id: 'o1', name: 'Oma kohde', order: 1 });
    expect(await replaceExampleSites()).toBe(false);
    expect((await db.sites.toArray()).map((s) => s.name)).toEqual(['Oma kohde']);
  });
});

describe('plussien muunnos', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('vanhat 1x/kk-plussat muuttuvat 30 pv lisätäpiksi, kirjaukset säilyvät', async () => {
    const { migrate } = await import('./migrate');
    await db.tasks.bulkAdd([
      { id: 'base', siteId: 's', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 1 }, preferredDays: [], allowedDays: [1, 2, 3, 4, 5], holidayPolicy: 'reschedule', estimateMin: 40, active: true, order: 0 },
      { id: 'plus', siteId: 's', name: 'Porrasaskelmat (plus)', frequency: { type: 'monthly', everyMonths: 1 }, preferredDays: [], allowedDays: [1, 3], linkedTaskId: 'base', soft: true, holidayPolicy: 'reschedule', estimateMin: 30, active: true, order: 1, notes: 'Askelmat mukaan ylhäältä alas. Kellota koko kierros porrashuoneisiin ja kuittaa tämä ✓:llä.' },
      { id: 'kerho', siteId: 's', name: 'Kerhohuone', frequency: { type: 'monthly', everyMonths: 1 }, preferredDays: [], allowedDays: [1, 2, 3, 4, 5], holidayPolicy: 'reschedule', estimateMin: 30, active: true, order: 2 },
    ]);
    await db.logs.add({ id: 'l', date: '2026-12-01', taskId: 'plus', siteId: 's', segments: [], done: true });
    await migrate();
    const plus = (await db.tasks.get('plus'))!;
    expect(plus.frequency).toEqual({ type: 'interval', days: 30 });
    expect(plus.allowedDays).toEqual([1, 2, 3, 4]);
    expect(plus.notes).toBe('Askelmat mukaan ylhäältä alas.');
    expect((await db.tasks.get('kerho'))!.frequency.type).toBe('monthly');
    expect(await db.logs.count()).toBe(1);
  });
});

describe('saunat torstaille', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('vanhat saunat siirtyvät to/pe, itse muutettuihin ei kosketa', async () => {
    const { migrate } = await import('./migrate');
    const base = { siteId: 's', holidayPolicy: 'reschedule' as const, estimateMin: 20, active: true, order: 0 };
    await db.kv.put({ key: 'migration', value: 1 });
    await db.tasks.bulkAdd([
      { ...base, id: 'sauna', name: 'Sauna', frequency: { type: 'weekly', times: 1 }, preferredDays: [], allowedDays: [1, 2, 3, 4, 5] },
      { ...base, id: 'plus', name: 'Sauna (plus)', frequency: { type: 'interval', days: 30 }, preferredDays: [], allowedDays: [1, 2, 3, 4, 5], linkedTaskId: 'sauna', soft: true },
      { ...base, id: 'oma', siteId: 't', name: 'Sauna', frequency: { type: 'weekly', times: 1 }, preferredDays: [2], allowedDays: [1, 2, 3, 4, 5] },
    ]);
    await migrate();
    expect((await db.tasks.get('sauna'))!).toMatchObject({ preferredDays: [4], allowedDays: [4, 5] });
    expect((await db.tasks.get('plus'))!.allowedDays).toEqual([4, 5]);
    expect((await db.tasks.get('oma'))!.preferredDays).toEqual([2]);
  });
});

describe('Sorvarinkatu 66', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('käytävät joka 2. viikko viimeisimmästä kerrasta, imurointi muistiinpanoon', async () => {
    const { migrate } = await import('./migrate');
    const base = { siteId: 'ins', holidayPolicy: 'reschedule' as const, estimateMin: 30, active: true, order: 0, preferredDays: [], allowedDays: [2, 4] as (2 | 4)[] };
    await db.kv.put({ key: 'migration', value: 2 });
    await db.sites.add({ id: 'ins', name: 'Sorvarinkatu 66', order: 1 });
    await db.tasks.bulkAdd([
      { ...base, id: 'kay', name: 'Käytävät ja varastot', frequency: { type: 'weekly', times: 1 } },
      { ...base, id: 'por', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 2 }, notes: 'Ylhäältä alas + aulat.' },
    ]);
    await db.logs.add({ id: 'l', date: '2026-12-03', taskId: 'kay', siteId: 'ins', segments: [], done: true });
    await migrate();
    expect((await db.tasks.get('kay'))!.frequency).toEqual({ type: 'weekly', times: 1, everyWeeks: 2, anchorDate: '2026-12-03' });
    expect((await db.tasks.get('por'))!.notes).toContain('Matot imuroidaan');
  });
});

describe('ma/ke/pe-kohteet ja pyykinpesu', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('Kaakelipolun työt vain ma/ke/pe, pesula keskiviikkona; Lastupolulle pyykinpesu pe', async () => {
    const { migrate } = await import('./migrate');
    const base = { holidayPolicy: 'reschedule' as const, estimateMin: 20, active: true, order: 0, frequency: { type: 'weekly' as const, times: 1 } };
    await db.kv.put({ key: 'migration', value: 3 });
    await db.sites.bulkAdd([
      { id: 'lp', name: 'Kaakelipolku 1', notes: '3 rappua, 6 kerrosta', order: 1 },
      { id: 'mp', name: 'Lastupolku 4', order: 2 },
    ]);
    await db.tasks.bulkAdd([
      { ...base, id: 'pes', siteId: 'lp', name: 'Pesulan siivous', preferredDays: [], allowedDays: [1, 2, 3, 4, 5] },
      { ...base, id: 'plus', siteId: 'lp', name: 'Porrasaskelmat (plus)', preferredDays: [], allowedDays: [1, 3] },
      { ...base, id: 'aula', siteId: 'mp', name: 'Aula', preferredDays: [1, 3, 5], allowedDays: [1, 2, 3, 4, 5] },
    ]);
    await migrate();
    expect(await db.tasks.get('pes')).toMatchObject({ preferredDays: [3], allowedDays: [1, 3, 5] });
    expect((await db.tasks.get('plus'))!.allowedDays).toEqual([1, 3]);
    expect((await db.tasks.get('aula'))!.allowedDays).toEqual([1, 2, 3, 4, 5]);
    expect((await db.sites.get('lp'))!.notes).toBe('3 rappua, 6 kerrosta. Käynnit ma, ke ja pe.');
    const pyykki = (await db.tasks.where('siteId').equals('mp').toArray()).find((t) => t.name === 'Pyykinpesu');
    expect(pyykki).toMatchObject({ preferredDays: [5], allowedDays: [5], order: 1 });
    await migrate(); // ei tuplaa
    expect((await db.tasks.where('siteId').equals('mp').toArray()).filter((t) => t.name === 'Pyykinpesu')).toHaveLength(1);
  });
});

describe('Kaakelipolun ja Nuppikujan porrashuoneet 2x/vk', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('3x/vk → 2x/vk ma ja ke; perjantai jää varapäiväksi ja aulalle tarkastus', async () => {
    const { migrate } = await import('./migrate');
    await db.kv.put({ key: 'migration', value: 8 });
    const base = { holidayPolicy: 'skip' as const, estimateMin: 60, active: true, order: 0, allowedDays: [1, 3, 5] as (1 | 3 | 5)[] };
    await db.sites.bulkAdd([
      { id: 'lp', name: 'Kaakelipolku 1', order: 1 },
      { id: 'tk', name: 'Nuppikuja 1', order: 2 },
      { id: 'tr', name: 'Valssikatu 7 A-B', order: 3 },
    ]);
    const old = 'Sisältää aulan nihkeäpyyhinnän. Perjantaina usein riittää aulojen tarkastussiivous.';
    await db.tasks.bulkAdd([
      { ...base, id: 'lpp', siteId: 'lp', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 3, 5], notes: old },
      { ...base, id: 'lpa', siteId: 'lp', name: 'Aula', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 3, 5], notes: 'Mattojen imurointi' },
      // itse muutettu muistiinpano ja päivät säilyvät
      { ...base, id: 'tkp', siteId: 'tk', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 5], notes: 'Oma' },
      { ...base, id: 'trp', siteId: 'tr', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 3, 5] },
    ]);
    await migrate();
    expect(await db.tasks.get('lpp')).toMatchObject({ frequency: { type: 'weekly', times: 2 }, preferredDays: [1, 3], allowedDays: [1, 3, 5], notes: 'Sisältää aulan nihkeäpyyhinnän.' });
    expect(await db.tasks.get('lpa')).toMatchObject({ frequency: { type: 'weekly', times: 3 }, notes: 'Mattojen imurointi. Perjantaina aulojen tarkastussiivous.' });
    expect(await db.tasks.get('tkp')).toMatchObject({ frequency: { type: 'weekly', times: 2 }, preferredDays: [1, 5], notes: 'Oma' });
    // muut kohteet ennallaan
    expect((await db.tasks.get('trp'))!.frequency).toEqual({ type: 'weekly', times: 3 });
  });

  it('uusi kohdelista: porrashuoneet 2x/vk ma ja ke', () => {
    const { sites, tasks } = buildSeed(SEED_SITES);
    for (const name of ['Kaakelipolku 1', 'Nuppikuja 1']) {
      const site = sites.find((s) => s.name === name)!;
      const porras = tasks.find((t) => t.siteId === site.id && t.name === 'Porrashuoneet ylhäältä alas')!;
      expect(porras).toMatchObject({ frequency: { type: 'weekly', times: 2 }, preferredDays: [1, 3], allowedDays: [1, 3, 5] });
      expect(tasks.find((t) => t.siteId === site.id && t.name === 'Aula')!.frequency).toEqual({ type: 'weekly', times: 3 });
    }
  });
});

describe('kuukausityö-ilmoitusten osoitteet', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('Aamu-kohteille osoite, muille ei', async () => {
    const { migrate } = await import('./migrate');
    await db.kv.put({ key: 'migration', value: 5 });
    await db.sites.bulkAdd([
      { id: 'a', name: 'Valssikatu 2 A-C', order: 1 },
      { id: 'b', name: 'Valssikatu 7 C-D', order: 2 },
      { id: 'c', name: 'Kaakelipolku 1', order: 3 },
    ]);
    await migrate();
    expect((await db.sites.get('a'))!.reportAs).toBe('Valssikatu 2');
    expect((await db.sites.get('b'))!.reportAs).toBe('Valssikatu 7');
    expect((await db.sites.get('c'))!.reportAs).toBeUndefined();
  });
});

describe('Aamu-aula 2x/vk', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('3x → 2x ja sisältyy porrashuoneisiin; muut kohteet ennallaan', async () => {
    const { migrate } = await import('./migrate');
    const base = { holidayPolicy: 'skip' as const, estimateMin: 15, active: true, order: 0, allowedDays: [1, 2, 3, 4, 5] as (1 | 2 | 3 | 4 | 5)[] };
    await db.kv.put({ key: 'migration', value: 6 });
    await db.sites.bulkAdd([
      { id: 'mp', name: 'Lastupolku 4', order: 1 },
      { id: 'lp', name: 'Kaakelipolku 1', order: 2 },
    ]);
    await db.tasks.bulkAdd([
      { ...base, id: 'aula', siteId: 'mp', name: 'Aula', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 3, 5] },
      { ...base, id: 'porras', siteId: 'mp', name: 'Porrashuoneet ylhäältä alas', frequency: { type: 'weekly', times: 1 }, preferredDays: [] },
      { ...base, id: 'lpaula', siteId: 'lp', name: 'Aula', frequency: { type: 'weekly', times: 3 }, preferredDays: [1, 3, 5] },
    ]);
    await migrate();
    expect(await db.tasks.get('aula')).toMatchObject({ frequency: { type: 'weekly', times: 2 }, coveredBy: 'porras', preferredDays: [1, 3, 5] });
    expect((await db.tasks.get('lpaula'))!.frequency).toEqual({ type: 'weekly', times: 3 });
  });
});

describe('pyykinpesun aikaikkuna', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('pyykinpesulle klo 7–9, itse asetettu ikkuna säilyy', async () => {
    const { migrate } = await import('./migrate');
    const base = { holidayPolicy: 'reschedule' as const, estimateMin: 15, active: true, order: 0, preferredDays: [5] as 5[], allowedDays: [5] as 5[], frequency: { type: 'weekly' as const, times: 1 } };
    await db.kv.put({ key: 'migration', value: 7 });
    await db.sites.bulkAdd([
      { id: 'mp', name: 'Lastupolku 4', order: 1 },
      { id: 'mp2', name: 'Muu', order: 2 },
    ]);
    await db.tasks.bulkAdd([
      { ...base, id: 'pesu', siteId: 'mp', name: 'Pyykinpesu' },
      { ...base, id: 'muu', siteId: 'mp2', name: 'Pyykinpesu' },
    ]);
    await migrate();
    expect((await db.tasks.get('pesu'))!.timeWindow).toEqual({ start: '07:00', end: '09:00' });
    expect((await db.tasks.get('muu'))!.timeWindow).toBeUndefined();

    await db.kv.put({ key: 'migration', value: 7 });
    await db.tasks.update('pesu', { timeWindow: { start: '06:30', end: '08:00' } });
    await migrate();
    expect((await db.tasks.get('pesu'))!.timeWindow).toEqual({ start: '06:30', end: '08:00' });
  });
});

describe('kohteiden sijainnit', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('migraatio lisää sijainnit, mutta ei muuta itse asetettua', async () => {
    const { migrate } = await import('./migrate');
    await db.kv.put({ key: 'migration', value: 9 });
    await db.sites.bulkAdd([
      { id: 'mp', name: 'Lastupolku 4', order: 1 },
      { id: 'lp', name: 'Kaakelipolku 1', order: 2, lat: 61.5, lon: 23.9 },
      { id: 'oma', name: 'Oma kohde', order: 3 },
    ]);
    await migrate();
    expect(await db.sites.get('mp')).toMatchObject({ lat: 61.495700, lon: 23.803265 });
    expect(await db.sites.get('lp')).toMatchObject({ lat: 61.5, lon: 23.9 });
    expect((await db.sites.get('oma'))!.lat).toBeUndefined();
    expect((await db.kv.get('migration'))!.value).toBe(10);
  });

  it('uudella kohdelistalla on sijainnit', () => {
    const { sites } = buildSeed(SEED_SITES);
    expect(sites.every((s) => s.lat !== undefined && s.lon !== undefined)).toBe(true);
  });
});
