import { addDays, parseISODate, toISODate } from '../lib/dates';
import { db } from './db';

/**
 * Käyttötilasto: pelkät laskurit (montako kertaa toimintoa käytettiin minäkin päivänä).
 * Tiedot ovat vain puhelimessa (kv 'usage') ja tulevat mukaan varmuuskopioon.
 */
export const USAGE_EVENTS = {
  'app.open': { group: 'Näkymät', label: 'Sovellus avattu' },
  'view.today': { group: 'Näkymät', label: 'Tänään' },
  'view.week': { group: 'Näkymät', label: 'Viikko' },
  'view.month': { group: 'Näkymät', label: 'Kuukausi' },
  'view.sites': { group: 'Näkymät', label: 'Kohteet' },
  'sites.open': { group: 'Näkymät', label: 'Kohde avattu (Kohteet)' },
  'view.map': { group: 'Näkymät', label: 'Kartta (Tänään)' },
  'timerbar.open': { group: 'Muut', label: 'Kellopalkista ajastinpaneeli' },
  'timerbar.pause': { group: 'Muut', label: 'Kellopalkista pysäytys' },
  'timerbar.done': { group: 'Muut', label: 'Kellopalkista valmis' },
  'view.stats': { group: 'Näkymät', label: 'Tilastot' },
  'view.settings': { group: 'Näkymät', label: 'Asetukset' },

  'day.start': { group: 'Työpäivä', label: 'Työpäivä aloitettu' },
  'day.startAt': { group: 'Työpäivä', label: 'Aloitettu aiemmalla kellonajalla' },
  'day.startEdit': { group: 'Työpäivä', label: 'Aloitusaikaa korjattu jälkikäteen' },
  'day.end': { group: 'Työpäivä', label: 'Työpäivä lopetettu' },
  'day.summary': { group: 'Työpäivä', label: 'Päivän yhteenveto avattu uudelleen' },
  'pause.break': { group: 'Työpäivä', label: '☕ Tauko' },
  'pause.away': { group: 'Työpäivä', label: '🚶 Poissa' },

  'visit.plan': { group: 'Käynnit', label: 'Aloita (suunnitelmasta)' },
  'visit.suggestion': { group: 'Käynnit', label: 'Käynti ehdotuksista' },
  'visit.other': { group: 'Käynnit', label: '📍 Muu kohde…' },
  'visit.end': { group: 'Käynnit', label: 'Lopeta käynti' },

  'task.timer': { group: 'Työt', label: 'Työn kello käynnistetty' },
  'task.sheet': { group: 'Työt', label: 'Ajastinpaneeli avattu' },
  'task.shift': { group: 'Työt', label: 'Kellon aloitusta siirretty (−1/+1 min)' },
  'task.done': { group: 'Työt', label: 'Työ merkitty valmiiksi' },
  'task.undo': { group: 'Työt', label: 'Merkintä peruttu' },
  'task.deleteTiming': { group: 'Työt', label: 'Vahinkokellotus poistettu' },
  'addon.done': { group: 'Työt', label: 'Lisätäppä (plus, jaksottainen)' },
  'today.others': { group: 'Työt', label: '"Muut tämän kohteen työt" avattu' },
  'extra.add': { group: 'Työt', label: 'Lisätyö lisätty' },

  'week.mark': { group: 'Viikko ja kuukausi', label: 'Merkintä viikkonäkymästä' },
  'month.mark': { group: 'Viikko ja kuukausi', label: 'Kk-työ merkitty kuukausinäkymästä' },
  'receipt.open': { group: 'Viikko ja kuukausi', label: '📋 Kuittauslista avattu' },
  'receipt.remind': { group: 'Viikko ja kuukausi', label: 'Kuittausmuistutus näytetty' },
  'report.whatsapp': { group: 'Viikko ja kuukausi', label: 'Kk-ilmoitus WhatsAppiin' },
  'report.mark': { group: 'Viikko ja kuukausi', label: 'Kk-ilmoitus merkitty käsin' },

  'orders.open': { group: 'Tilauslista', label: '🛒 Tilauslista avattu' },
  'orders.add': { group: 'Tilauslista', label: 'Tilaus lisätty' },
  'orders.send': { group: 'Tilauslista', label: 'Tilauslista WhatsAppiin' },

  'sites.edit': { group: 'Muut', label: 'Kohteen tai työn muokkaus' },
  'backup.export': { group: 'Muut', label: 'Varmuuskopio ladattu' },
} as const;

export type UsageEvent = keyof typeof USAGE_EVENTS;

export interface UsageData {
  /** Päivä, josta seuranta alkoi */
  since: string;
  days: Record<string, Partial<Record<UsageEvent, number>>>;
}

/** Kauanko päiväkohtaiset laskurit säilytetään */
export const USAGE_KEEP_DAYS = 183;

/** Lisää tapahtuma (puhdas funktio) ja poista liian vanhat päivät. */
export function addUsage(data: UsageData | undefined, date: string, ev: UsageEvent): UsageData {
  const since = data?.since ?? date;
  const cutoff = addDays(date, -USAGE_KEEP_DAYS);
  const days: UsageData['days'] = {};
  for (const [d, counts] of Object.entries(data?.days ?? {})) if (d > cutoff) days[d] = counts;
  days[date] = { ...days[date], [ev]: (days[date]?.[ev] ?? 0) + 1 };
  return { since, days };
}

export interface UsageRow {
  event: UsageEvent;
  group: string;
  label: string;
  /** Käyttökerrat viimeisen `periodDays` päivän aikana (tänään mukaan lukien) */
  recent: number;
  total: number;
  lastDate?: string;
}

/** Yhteenveto kaikista tapahtumista, myös käyttämättömistä. */
export function usageSummary(data: UsageData | undefined, today: string, periodDays = 30): UsageRow[] {
  const from = addDays(today, -(periodDays - 1));
  return (Object.keys(USAGE_EVENTS) as UsageEvent[]).map((event) => {
    let recent = 0;
    let total = 0;
    let lastDate: string | undefined;
    for (const [d, counts] of Object.entries(data?.days ?? {})) {
      const n = counts[event] ?? 0;
      if (!n) continue;
      total += n;
      if (d >= from && d <= today) recent += n;
      if (!lastDate || d > lastDate) lastDate = d;
    }
    return { event, ...USAGE_EVENTS[event], recent, total, lastDate };
  });
}

/** Tekstinä liitettäväksi keskusteluun. */
export function usageText(data: UsageData | undefined, today: string): string {
  const rows = usageSummary(data, today);
  const fmt = (d: string) => {
    const x = parseISODate(d);
    return `${x.getDate()}.${x.getMonth() + 1}.`;
  };
  const lines = [`Siivoushommat – käyttötilasto ${fmt(today)} (seuranta alkoi ${fmt(data?.since ?? today)})`, '30 pv / yhteensä / viimeksi'];
  let group = '';
  for (const r of rows) {
    if (r.group !== group) {
      group = r.group;
      lines.push('', `${group}:`);
    }
    lines.push(`- ${r.label}: ${r.recent} / ${r.total} / ${r.lastDate ? fmt(r.lastDate) : 'ei koskaan'}`);
  }
  return lines.join('\n');
}

export async function loadUsage(): Promise<UsageData | undefined> {
  return (await db.kv.get('usage'))?.value as UsageData | undefined;
}

let chain: Promise<unknown> = Promise.resolve();

/** Kirjaa käyttökerta. Ei koskaan kaada sovellusta. */
export function track(ev: UsageEvent, date = toISODate(new Date())): Promise<unknown> {
  chain = chain
    .then(() =>
      db.transaction('rw', db.kv, async () => {
        const data = (await db.kv.get('usage'))?.value as UsageData | undefined;
        await db.kv.put({ key: 'usage', value: addUsage(data, date, ev) });
      }),
    )
    .catch(() => undefined);
  return chain;
}
