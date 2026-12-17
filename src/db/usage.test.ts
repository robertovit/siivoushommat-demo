import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { addUsage, loadUsage, track, usageSummary, usageText } from './usage';

describe('käyttötilasto', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('laskee päiväkohtaisesti ja muistaa aloituspäivän', () => {
    let d = addUsage(undefined, '2026-12-10', 'receipt.open');
    d = addUsage(d, '2026-12-10', 'receipt.open');
    d = addUsage(d, '2026-12-11', 'view.week');
    expect(d).toEqual({ since: '2026-12-10', days: { '2026-12-10': { 'receipt.open': 2 }, '2026-12-11': { 'view.week': 1 } } });
  });

  it('poistaa yli puoli vuotta vanhat päivät', () => {
    const d = addUsage({ since: '2026-01-01', days: { '2026-01-01': { 'view.week': 3 }, '2026-11-01': { 'view.week': 1 } } }, '2026-12-10', 'view.week');
    expect(Object.keys(d.days)).toEqual(['2026-11-01', '2026-12-10']);
    expect(d.since).toBe('2026-01-01');
  });

  it('yhteenveto: 30 pv, yhteensä, viimeksi; käyttämättömät mukana', () => {
    const data = { since: '2026-10-01', days: { '2026-10-05': { 'receipt.open': 4 }, '2026-12-01': { 'receipt.open': 1 }, '2026-12-10': { 'receipt.open': 2 } } };
    const rows = usageSummary(data, '2026-12-10');
    expect(rows.find((r) => r.event === 'receipt.open')).toMatchObject({ recent: 3, total: 7, lastDate: '2026-12-10' });
    expect(rows.find((r) => r.event === 'report.whatsapp')).toMatchObject({ recent: 0, total: 0, lastDate: undefined });
    const text = usageText(data, '2026-12-10');
    expect(text).toContain('seuranta alkoi 1.10.');
    expect(text).toContain('- 📋 Kuittauslista avattu: 3 / 7 / 10.12.');
    expect(text).toContain('- Kk-ilmoitus WhatsAppiin: 0 / 0 / ei koskaan');
  });

  it('track tallentaa peräkkäiset kirjaukset kaikki', async () => {
    track('view.today', '2026-12-10');
    track('view.today', '2026-12-10');
    await track('day.start', '2026-12-10');
    expect((await loadUsage())?.days['2026-12-10']).toEqual({ 'view.today': 2, 'day.start': 1 });
  });
});
