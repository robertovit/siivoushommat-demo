// Tietomalli. Ajat ovat millisekunteja (Date.now()), päivät muotoa YYYY-MM-DD.

/** ma = 1 … pe = 5 */
export type Weekday = 1 | 2 | 3 | 4 | 5;
export const WORKDAYS: Weekday[] = [1, 2, 3, 4, 5];

export type Frequency =
  /** everyWeeks = 2: joka toinen viikko; anchorDate = jonkin käyntiviikon päivä (YYYY-MM-DD) */
  | { type: 'weekly'; times: number; everyWeeks?: number; anchorDate?: string }
  /** Kerran kuukaudessa, joka everyMonths. kuukausi alkaen anchorMonth:sta (1–12); välikuukausina ei tehdä. */
  | { type: 'monthly'; everyMonths: number; anchorMonth?: number }
  /** Liukuva väli: ehdotetaan, kun edellisestä kerrasta on kulunut days päivää (esim. plussat 30 pv) */
  | { type: 'interval'; days: number };

export interface Site {
  id: string;
  name: string;
  address?: string;
  notes?: string;
  /** Tavallinen kiertojärjestys */
  order: number;
  /** Lounaspaikka: kerhohuoneessa mikro, jossa lounas syödään */
  lunchSpot?: boolean;
  /** Kuukausityöt ilmoitetaan WhatsAppiin tällä osoitteella (saman osoitteen talot yhdessä, esim. Valssikatu 2) */
  reportAs?: string;
  /** Sijainti kartalla (WGS84) */
  lat?: number;
  lon?: number;
}

export type HolidayPolicy = 'skip' | 'reschedule';

export interface Task {
  id: string;
  siteId: string;
  name: string;
  frequency: Frequency;
  /** Päivät, joina työ tavallisesti tehdään */
  preferredDays: Weekday[];
  /** Päivät, joille työn voi tarvittaessa siirtää */
  allowedDays: Weekday[];
  /** Kk-työ, joka tehdään samana päivänä kuin tämä (viikko)työ */
  linkedTaskId?: string;
  /**
   * Ei ehdoteta päivänä, jona tämä toinen työ on suunnitelmassa tai tehty, koska se sisältää tämän
   * (esim. aula sisältyy porrashuoneiden ylhäältä alas -kierrokseen). Tarvittaessa työ löytyy valikosta.
   */
  coveredBy?: string;
  /** Lisätietoa työstä, näkyy käynnin aikana */
  notes?: string;
  /** Kellonaikaikkuna, jonka aikana työ aloitetaan (esim. 07:00–09:00). Sijoitetaan päivän alkuun. */
  timeWindow?: { start: string; end: string };
  /** false = loma/sairaspäivänä kukaan ei tuuraa, joten kerta siirtyy (oletus: tuuraaja hoitaa) */
  substituteCovers?: boolean;
  /** Joustava kk-työ ("noin kerran kuussa"): ehdotetaan, mutta ei muutu pakolliseksi kuun lopussa */
  soft?: boolean;
  /** Arkipyhänä: skip = kerta jää väliin, reschedule = tehdään toisena päivänä */
  holidayPolicy: HolidayPolicy;
  estimateMin: number;
  active: boolean;
  order: number;
}

export type PauseType = 'break' | 'lunch' | 'away';
export interface Pause {
  type: PauseType;
  start: number;
  end?: number;
}

/** normal = työpäivä, off = loma/sairas (tuuraaja hoitaa), holiday = arkipyhä */
export type DayStatus = 'normal' | 'vacation' | 'sick' | 'holiday';

export interface WorkDay {
  date: string;
  /** Asetettu käsin; muuten päätellään arkipyhäkalenterista */
  status?: DayStatus;
  start?: number;
  end?: number;
  pauses: Pause[];
}

export interface Visit {
  id: string;
  date: string;
  siteId: string;
  start: number;
  end?: number;
}

export interface Segment {
  start: number;
  end?: number;
}

export interface TaskLog {
  id: string;
  date: string;
  taskId: string;
  siteId: string;
  visitId?: string;
  /** Kellotetut jaksot; tyhjä, jos työ vain kuitattiin */
  segments: Segment[];
  done: boolean;
  doneAt?: number;
}

export interface ExtraTask {
  id: string;
  /** Päivä, jolle työ on lisätty; siirtyy eteenpäin, kunnes tehty */
  date: string;
  siteId?: string;
  visitId?: string;
  name: string;
  estimateMin: number;
  segments: Segment[];
  done: boolean;
  doneAt?: number;
}

export interface Settings {
  workStart: string; // "07:00"
  workEnd: string; // "15:00"
  /** Kaikki tauot yhteensä (lounas + kahvitauot), sisältyy työpäivän pituuteen */
  pauseMin: number;
  /** Tavoitekuormitus suhteessa käytettävissä olevaan aikaan */
  targetLoadMin: number;
  targetLoadMax: number;
  defaultTravelMin: number;
  /** Virallisen työajan kirjauksen osoite (avataan päivän aloituksessa ja lopetuksessa); tyhjä = ei käytössä */
  workTimeUrl: string;
}

export const DEFAULT_SETTINGS: Settings = {
  workStart: '07:00',
  workEnd: '15:00',
  pauseMin: 60,
  targetLoadMin: 0.85,
  targetLoadMax: 1.0,
  defaultTravelMin: 5,
  workTimeUrl: '',
};

/** Yhdistää tallennetut asetukset oletuksiin; vanhat erilliset tauot muunnetaan yhdeksi kokonaisajaksi. */
export function normalizeSettings(saved: Partial<Settings> & { breakCount?: number; breakMin?: number; lunchMin?: number }): Settings {
  const { breakCount, breakMin, lunchMin, ...rest } = saved;
  const s: Settings = { ...DEFAULT_SETTINGS, ...rest };
  if (saved.pauseMin === undefined && (breakCount !== undefined || lunchMin !== undefined)) {
    s.pauseMin = (breakCount ?? 0) * (breakMin ?? 0) + (lunchMin ?? 0);
  }
  return s;
}

/**
 * Lisätäppä: pohjatyön yhteydessä tehtävä työ (plus-kierros, jaksottainen pesula), joka kuitataan
 * täpällä pohjatyön alla ilman omaa kelloa. Kesto opitaan pohjatyön kellotuksesta.
 */
export function isAddon(t: Task): boolean {
  return !!t.linkedTaskId;
}

/** Plus: liukuvan välin lisätäppä (noin 30 pv välein). */
export function isPlus(t: Task): boolean {
  return t.frequency.type === 'interval' && !!t.linkedTaskId;
}

/** Lisätäpän lyhyt nimi merkeissä: "plus" tai esim. "jaksottainen". */
export function addonBadge(t: Task): string {
  return isPlus(t) ? 'plus' : t.name.replace(/^pesulan\s+/i, '').replace(/\s+siivous$/i, '');
}

export function uid(): string {
  return crypto.randomUUID();
}
