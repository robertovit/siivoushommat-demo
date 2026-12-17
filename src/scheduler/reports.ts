import { parseISODate, toISODate } from '../lib/dates';
import { isActiveMonth, type Snapshot } from './context';

const MONTHS_LOWER = ['tammikuu', 'helmikuu', 'maaliskuu', 'huhtikuu', 'toukokuu', 'kesäkuu', 'heinäkuu', 'elokuu', 'syyskuu', 'lokakuu', 'marraskuu', 'joulukuu'];

/** Osoitteen kuukausitöiden tila ilmoitusta varten (esim. Valssikatu 2 = A-C + D-E). */
export interface AddressReport {
  address: string;
  /** Kuun ensimmäinen päivä, YYYY-MM-DD */
  month: string;
  siteIds: string[];
  total: number;
  done: number;
  /** Kaikki kuun kuukausityöt tehty */
  complete: boolean;
  /** Milloin ilmoitettu (ms) */
  reportedAt?: number;
  /** WhatsApp-viestin teksti */
  text: string;
}

export const reportKey = (month: string, address: string) => `${month.slice(0, 7)}|${address}`;

/** Kuun kuukausityö-ilmoitukset osoitteittain (vain kohteet, joille on asetettu ilmoitusosoite). */
export function monthReports(snap: Snapshot, monthFirst: string, today: string): AddressReport[] {
  const first = monthFirst.slice(0, 8) + '01';
  const d = parseISODate(first);
  const last = toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const byAddress = new Map<string, string[]>();
  for (const s of snap.sites) {
    if (!s.reportAs) continue;
    byAddress.set(s.reportAs, [...(byAddress.get(s.reportAs) ?? []), s.id]);
  }
  const reports: AddressReport[] = [];
  for (const [address, siteIds] of byAddress) {
    const tasks = snap.tasks.filter((t) => t.active && siteIds.includes(t.siteId) && t.frequency.type === 'monthly' && isActiveMonth(t, first));
    if (!tasks.length) continue;
    const done = tasks.filter((t) => snap.logs.some((l) => l.done && l.taskId === t.id && l.date >= first && l.date <= last)).length;
    // Edellisen kuun ilmoitukseen kuukauden nimi, esim. "Valssikatu 2 kuukausityöt marraskuu"
    const past = first.slice(0, 7) < today.slice(0, 7);
    reports.push({
      address,
      month: first,
      siteIds,
      total: tasks.length,
      done,
      complete: done === tasks.length,
      reportedAt: snap.reports?.[reportKey(first, address)],
      text: `${address} kuukausityöt${past ? ` ${MONTHS_LOWER[d.getMonth()]}` : ''}`,
    });
  }
  return reports;
}

/** WhatsApp avautuu valmiilla viestillä; ryhmä valitaan WhatsAppissa. */
export const whatsAppUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
