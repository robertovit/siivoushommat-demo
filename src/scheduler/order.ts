import { weekday } from '../lib/dates';
import type { Snapshot } from './context';

/** Montako aiempaa saman viikonpäivän työpäivää katsotaan */
export const LEARN_DAYS = 8;
/** Uudempi päivä painaa enemmän: paino kerrotaan tällä joka päivä taaksepäin */
const DECAY = 0.85;
/** Näin monen päivän jälkeen opittu järjestys painaa täysin (vähällä datalla etäisyys ratkaisee) */
const FULL_CONFIDENCE_DAYS = 6;

/** Opittu kohdejärjestys tälle viikonpäivälle. */
export interface LearnedOrder {
  /** Montako aiempaa päivää oppimisessa oli mukana */
  days: number;
  /**
   * Kuinka vahvasti kohde a on yleensä ollut ennen kohdetta b (0–1).
   * 0 = ei näyttöä tai yhtä usein kumpaankin suuntaan, 1 = aina ennen ja paljon dataa.
   */
  before(a: string, b: string): number;
}

/** Päivän kohteet siinä järjestyksessä kuin niissä ensimmäisen kerran käytiin. */
function dayOrder(snap: Snapshot, date: string): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  for (const v of snap.visits.filter((x) => x.date === date).sort((a, b) => a.start - b.start)) {
    if (seen.has(v.siteId)) continue;
    seen.add(v.siteId);
    order.push(v.siteId);
  }
  return order;
}

/**
 * Opi työjärjestys saman viikonpäivän aiemmista käynneistä (esim. viimeiset 8 perjantaita).
 * Jokaisesta kohdeparista lasketaan, kumpi on yleensä ollut ensin; uusimmat päivät painavat eniten.
 * Vaihteleva järjestys kumoaa itsensä, joten vain toistuva tapa vaikuttaa reittiin.
 * Kun päivä on jo alkanut (startSite), opitaan vain päivistä, jotka alkoivat samasta kohteesta:
 * eri paikasta aloitettuna vanha reitti ei päde, vaan etäisyys ratkaisee.
 */
export function learnOrder(snap: Snapshot, date: string, startSite: string | null = null): LearnedOrder {
  const wd = weekday(date);
  const dates = [...new Set(snap.visits.map((v) => v.date))]
    .filter((d) => d < date && weekday(d) === wd)
    .sort()
    .reverse();
  const days: string[][] = [];
  for (const d of dates) {
    const order = dayOrder(snap, d);
    if (startSite && order[0] !== startSite) continue;
    if (order.length >= 2) days.push(order);
    if (days.length >= LEARN_DAYS) break;
  }
  // pair.get(a>b) = painotettu määrä päiviä, joina a oli ennen b:tä
  const pair = new Map<string, number>();
  let weightSum = 0;
  days.forEach((order, k) => {
    const w = DECAY ** k;
    weightSum += w;
    for (let i = 0; i < order.length; i++)
      for (let j = i + 1; j < order.length; j++) {
        const key = `${order[i]}>${order[j]}`;
        pair.set(key, (pair.get(key) ?? 0) + w);
      }
  });
  const confidence = Math.min(1, days.length / FULL_CONFIDENCE_DAYS);
  return {
    days: days.length,
    before(a, b) {
      const ab = pair.get(`${a}>${b}`) ?? 0;
      const ba = pair.get(`${b}>${a}`) ?? 0;
      if (ab + ba === 0 || weightSum === 0) return 0;
      // Suunnan selvyys (0–1) × kuinka suuressa osassa päivistä pari oli mukana × kertynyt data
      const clarity = Math.max(0, (ab - ba) / (ab + ba));
      const coverage = (ab + ba) / weightSum;
      return clarity * coverage * confidence;
    },
  };
}

export const NO_LEARNED_ORDER: LearnedOrder = { days: 0, before: () => 0 };
