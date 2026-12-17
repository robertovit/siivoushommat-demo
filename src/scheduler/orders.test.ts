import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import * as A from '../db/actions';
import { db } from '../db/db';
import { DEFAULT_SETTINGS, type Site } from '../db/schema';
import { type OrdersData, groupOrders, openOrders, orderMessage, orderSendDay, orderSuggestions, sentThisMonth } from './orders';

const sites: Site[] = [
  { id: 'mp', name: 'Lastupolku 4', order: 9 },
  { id: 't9', name: 'Kisällinkatu 9', order: 8 },
  { id: 'lp', name: 'Kaakelipolku 1', order: 1 },
];
const item = (id: string, siteId: string | null, text: string, createdAt = 0, sentAt?: number) => ({ id, siteId, text, createdAt, sentAt });

describe('tilauslista', () => {
  it('viesti: kohteet kiertojärjestyksessä, ranskalaiset viivat, tyhjä rivi välissä, yleiset viimeisenä', () => {
    const items = [item('1', 'mp', 'WC-paperi'), item('2', null, 'Roskapusseja'), item('3', 't9', 'Käsipaperi'), item('4', 'mp', 'Saippua'), item('5', 'poistettu', 'Mopit')];
    expect(orderMessage(items, sites)).toBe('Kisällinkatu 9\n- Käsipaperi\n\nLastupolku 4\n- WC-paperi\n- Saippua\n\nYleiset\n- Roskapusseja\n- Mopit');
    expect(groupOrders(items, sites).map((g) => g.heading)).toEqual(['Kisällinkatu 9', 'Lastupolku 4', 'Yleiset']);
  });

  it('lähetetyt eivät ole avoimella listalla; pikavalinnat yleisimmät ensin', () => {
    const data: OrdersData = { items: [item('1', 'mp', 'WC-paperi', 1, 100), item('2', 'lp', 'wc-paperi ', 2), item('3', null, 'Roskapusseja', 3)] };
    expect(openOrders(data).map((i) => i.id)).toEqual(['2', '3']);
    expect(orderSuggestions(data)).toEqual(['wc-paperi', 'Roskapusseja']);
  });
});

describe('tilauslistan tallennus', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
  const load = async () => (await db.kv.get('orders'))?.value as OrdersData;

  it('lisää, poista, lähetä ja kumoa', async () => {
    await A.addOrder('mp', '  WC-paperi ', 1);
    await A.addOrder(null, 'Roskapusseja', 2);
    await A.addOrder('mp', '   ', 3);
    let data = await load();
    expect(data.items.map((i) => i.text)).toEqual(['WC-paperi', 'Roskapusseja']);

    const sentAt = await A.markOrdersSent(data.items.map((i) => i.id), new Date('2026-12-25T08:00:00').getTime());
    data = await load();
    expect(openOrders(data)).toEqual([]);
    expect(sentThisMonth(data, '2026-12-25')).toBe(sentAt);
    expect(sentThisMonth(data, '2027-01-05')).toBeUndefined();

    await A.addOrder('t9', 'Käsipaperi', 4);
    await A.undoOrdersSent(sentAt);
    data = await load();
    expect(openOrders(data).map((i) => i.text)).toEqual(['WC-paperi', 'Roskapusseja', 'Käsipaperi']);

    await A.deleteOrder(data.items[0].id);
    expect((await load()).items.map((i) => i.text)).toEqual(['Roskapusseja', 'Käsipaperi']);
  });
});

describe('lähetyspäivä', () => {
  const snap = { settings: DEFAULT_SETTINGS, sites, tasks: [], logs: [], visits: [], days: [], extras: [] };
  it('kuun viimeinen työpäivä: viikonloppu ja pyhät ohitetaan', () => {
    // to 31.12.2026
    expect(orderSendDay(snap, '2026-12-01')).toBe('2026-12-31');
    // su 31.1.2027 → pe 29.1.
    expect(orderSendDay(snap, '2027-01-10')).toBe('2027-01-29');
    // pe 30.4.2027 (vappuaatto on työpäivä)
    expect(orderSendDay(snap, '2027-04-02')).toBe('2027-04-30');
  });

  it('oma vapaapäivä kuun lopussa siirtää lähetyksen sitä edeltävään työpäivään', () => {
    const s = { ...snap, days: [{ date: '2026-12-31', pauses: [], status: 'vacation' as const }] };
    expect(orderSendDay(s, '2026-12-01')).toBe('2026-12-30');
  });
});
