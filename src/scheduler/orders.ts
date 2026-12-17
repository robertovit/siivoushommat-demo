import { addDays, parseISODate, toISODate } from '../lib/dates';
import type { Site } from '../db/schema';
import { buildContext, type Snapshot } from './context';

/** Tilauslistan rivi, esim. "WC-paperi" Lastupolku 4:ään. */
export interface OrderItem {
  id: string;
  /** null = yleinen (pienet tarvikkeet, kuten roskapussit, ilman tiettyä kohdetta) */
  siteId: string | null;
  text: string;
  createdAt: number;
  /** Lähetetty WhatsAppiin (ms); lähettämättömät ovat avoimella listalla */
  sentAt?: number;
}

export interface OrdersData {
  items: OrderItem[];
}

/** Yleisten tilausten otsikko viestissä */
export const GENERAL_HEADING = 'Yleiset';

/**
 * Tilauslistan lähetyspäivä: kuun viimeinen työpäivä. Tilaus lähetetään kerran kuussa kuun viimeisellä
 * viikolla, mahdollisimman myöhään, jotta se on ajantasainen. Pyhät ja omat vapaapäivät ohitetaan.
 */
export function orderSendDay(snap: Snapshot, date: string): string {
  const ctx = buildContext(snap);
  const d0 = parseISODate(date);
  const first = date.slice(0, 8) + '01';
  let d = toISODate(new Date(d0.getFullYear(), d0.getMonth() + 1, 0));
  while (d > first && !ctx.isWorkingDay(d)) d = addDays(d, -1);
  return d;
}

/** Avoimet (lähettämättömät) tilaukset. */
export const openOrders = (data: OrdersData | undefined): OrderItem[] => (data?.items ?? []).filter((i) => !i.sentAt);

/** Avoimet tilaukset ryhmiteltyinä: kohteet kiertojärjestyksessä, yleiset viimeisenä. */
export function groupOrders(items: OrderItem[], sites: Site[]): { siteId: string | null; heading: string; items: OrderItem[] }[] {
  const groups: { siteId: string | null; heading: string; items: OrderItem[] }[] = [];
  for (const s of [...sites].sort((a, b) => a.order - b.order)) {
    const its = items.filter((i) => i.siteId === s.id);
    if (its.length) groups.push({ siteId: s.id, heading: s.name, items: its });
  }
  // Poistetun kohteen tilaukset yleisten joukkoon, ettei mitään katoa
  const known = new Set(sites.map((s) => s.id));
  const general = items.filter((i) => i.siteId === null || !known.has(i.siteId));
  if (general.length) groups.push({ siteId: null, heading: GENERAL_HEADING, items: general });
  return groups;
}

/**
 * WhatsApp-viesti: kohteen nimi ja sen alle tilaukset ranskalaisin viivoin, kohteiden välissä tyhjä rivi.
 */
export function orderMessage(items: OrderItem[], sites: Site[]): string {
  return groupOrders(items, sites)
    .map((g) => [g.heading, ...g.items.map((i) => `- ${i.text}`)].join('\n'))
    .join('\n\n');
}

/** Aiemmin kirjoitetut tilaukset pikavalinnoiksi, yleisimmät ensin. */
export function orderSuggestions(data: OrdersData | undefined, limit = 8): string[] {
  const count = new Map<string, { text: string; n: number; last: number }>();
  for (const i of data?.items ?? []) {
    const key = i.text.trim().toLowerCase();
    const prev = count.get(key);
    count.set(key, { text: prev && prev.last > i.createdAt ? prev.text : i.text.trim(), n: (prev?.n ?? 0) + 1, last: Math.max(prev?.last ?? 0, i.createdAt) });
  }
  return [...count.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, limit).map((x) => x.text);
}

/** Viimeisin lähetys tässä kuussa (ms), jos sellainen on. */
export function sentThisMonth(data: OrdersData | undefined, date: string): number | undefined {
  const month = date.slice(0, 7);
  const times = (data?.items ?? []).map((i) => i.sentAt).filter((t): t is number => !!t && toISODate(new Date(t)).slice(0, 7) === month);
  return times.length ? Math.max(...times) : undefined;
}
