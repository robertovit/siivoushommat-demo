// Kohteet ja työt helposti muokattavassa muodossa. Ladataan, kun sovellus avataan
// ensimmäisen kerran (tai Asetuksista "Palauta kohdelista").
//
// freq:    '3x/vk' | '2x/vk' | '1x/vk' | '1x/kk' | 'joka 2. kk' | 'joka 3. kk' …
// days:    tavalliset päivät, esim. 'ma,ke,pe'
// allowed: päivät, joille työn voi siirtää (oletus: kaikki arkipäivät)
// linked:  saman kohteen viikkotyö, jonka kanssa tämä tehdään
// start:   joka N. kk -työn yksi tekokuukausi (1–12), esim. joka 2. kk joulukuussa = 12 → joulu, helmi, huhti…
// est:     karkea kestoarvio minuutteina (tarkentuu kellotuksista)
// notes:   lisätietoa, näkyy työn kohdalla käynnin aikana
// anchor:  joka 2. vk -työn jonkin käyntiviikon päivä, esim. '2026-11-30'
// window:  aloitusikkuna, esim. '07:00-09:00' (sijoitetaan päivän alkuun)
// substitute: false = loma/sairaspäivänä kukaan ei tuuraa, kerta siirtyy

export interface SeedTask {
  name: string;
  freq: string;
  days?: string;
  allowed?: string;
  linked?: string;
  /** Saman kohteen työ, johon tämä sisältyy: ei ehdoteta samana päivänä (esim. aula porrashuoneissa) */
  coveredBy?: string;
  start?: number;
  est: number;
  notes?: string;
  /** Joka N. viikko -työn jonkin käyntiviikon päivä, esim. '2026-11-30' */
  anchor?: string;
  /** Aloitusikkuna, esim. '07:00-09:00' */
  window?: string;
  /** false = loma/sairaspäivänä ei tuuraajaa, kerta siirtyy */
  substitute?: boolean;
  /** Joustava kk-työ: ei muutu pakolliseksi kuun lopussa */
  soft?: boolean;
}

export interface SeedSite {
  name: string;
  /** Lounaspaikka (kerhohuoneessa mikro) */
  lunch?: boolean;
  /** Kuukausityöt ilmoitetaan WhatsAppiin tällä osoitteella */
  report?: string;
  address?: string;
  notes?: string;
  tasks: SeedTask[];
}

// Yhteiset määritykset kaikille kohteille
export const PORRAS_NOTE = 'Sisältää aulan nihkeäpyyhinnän.';
/** Vanha muistiinpano (porrashuoneet 3x/vk); migraatio vaihtaa sen, jos sitä ei ole itse muutettu */
export const OLD_PORRAS_NOTE = 'Sisältää aulan nihkeäpyyhinnän. Perjantaina usein riittää aulojen tarkastussiivous.';

/**
 * Aamu-kohteiden aula: itsenäisenä työnä 2x/vk (ma/ke/pe), koska porrashuoneiden ylhäältä alas
 * -kierros sisältää aulan. Kierroksen päivänä aulaa ei ehdoteta (löytyy tarvittaessa valikosta).
 */
const aamuAula = (est: number): SeedTask => ({
  name: 'Aula',
  freq: '2x/vk',
  days: 'ma,ke,pe',
  coveredBy: 'Porrashuoneet ylhäältä alas',
  est,
  notes: 'Mattojen imurointi',
});

/** Porrashuoneiden tavallinen kierros (kerrokset). Kaakelipolulla ja Nuppikujalla ma ja ke; perjantaina vain aulojen tarkastus. */
const PORRASHUONEET: SeedTask = { name: 'Porrashuoneet ylhäältä alas', freq: '2x/vk', days: 'ma,ke', est: 60, notes: PORRAS_NOTE };

/**
 * Oma sääntö: noin kerran kuussa kierros "plus"-tasolla, jolloin myös porrasaskelmat
 * ylhäältä alas. Lisätäppä porrashuoneiden kierrokseen; ehdotetaan, kun edellisestä
 * plussasta on 30 päivää. Kaakelipolulla ja Nuppikujalla ma tai ke (pe on kevyt).
 */
const PLUS: SeedTask = {
  name: 'Porrasaskelmat (plus)',
  freq: 'joka 30 pv',
  allowed: 'ma,ke',
  linked: PORRASHUONEET.name,
  soft: true,
  est: 30,
  notes: 'Askelmat mukaan ylhäältä alas.',
};

/** 1x/vk-porraskierroksen plus: kierros voi osua mille tahansa päivälle, joten ma–to. */
const PLUS_WEEKLY: SeedTask = { ...PLUS, allowed: 'ma,ti,ke,to' };

/** Aamu-kohteiden saunat siivotaan torstaisin, rästinä perjantaina. */
const SAUNA: SeedTask = { name: 'Sauna', freq: '1x/vk', days: 'to', allowed: 'to,pe', est: 20 };

/** Saunan plus: noin kerran kuussa perusteellisempi pesu saunavuoron yhteydessä (ei tiukka raja). */
const SAUNA_PLUS: SeedTask = {
  name: 'Sauna (plus)',
  freq: 'joka 30 pv',
  allowed: 'to,pe',
  linked: SAUNA.name,
  soft: true,
  est: 20,
  notes: 'Enemmän vesipesua: lauteet, lattiat ja seinät harjataan.',
};

export const INS_PORRAS_NOTE = 'Ylhäältä alas + aulat. Matot imuroidaan molemmissa rapuissa.';

/** Aamu-kohteiden kuukausityöt ilmoitetaan WhatsApp-ryhmään osoitteittain (saman osoitteen talot yhdessä). */
export const REPORT_ADDRESSES: Record<string, string> = {
  'Kisällinkatu 3 B': 'Kisällinkatu 3 B',
  'Valssikatu 2 A-C': 'Valssikatu 2',
  'Valssikatu 2 D-E': 'Valssikatu 2',
  'Valssikatu 7 A-B': 'Valssikatu 7',
  'Valssikatu 7 C-D': 'Valssikatu 7',
  'Kisällinkatu 9': 'Kisällinkatu 9',
  'Lastupolku 4': 'Lastupolku 4',
};

/** Kohteiden sijainnit kartalla [lat, lon] (Digitransitin osoitehaku; kulmakauppa = Kulmakuja 2). */
export const SITE_COORDS: Record<string, [number, number]> = {
  'Kaakelipolku 1': [61.494950, 23.792500],
  'Nuppikuja 1': [61.499643, 23.796506],
  'Kisällinkatu 3 B': [61.498309, 23.797347],
  'Valssikatu 2 A-C': [61.496891, 23.800135],
  'Valssikatu 2 D-E': [61.497236, 23.799250],
  'Valssikatu 7 A-B': [61.495843, 23.802334],
  'Valssikatu 7 C-D': [61.496033, 23.803688],
  'Kisällinkatu 9': [61.497371, 23.800722],
  'Lastupolku 4': [61.495700, 23.803265],
  'Sorvarinkatu 66': [61.496287, 23.795810],
  'Kalevan kulmakauppa (toimisto)': [61.501800, 23.798126],
};

/**
 * Sorvarinkatu (ratikkalinja) pohjoisesta etelään: Roope tulee töihin ja lähtee kotiin tätä katua pitkin,
 * ratikalla tai kävellen. Päivän reitti alkaa tai päättyy mahdollisimman lähellä sitä.
 */
export const COMMUTE_LINE: [number, number][] = [
  [61.5018, 23.7981],
  [61.4996, 23.7965],
  [61.4963, 23.7958],
  [61.4950, 23.7925],
];

/** Kohteet, joiden kerhohuoneessa lounas syödään (mikro). */
export const LUNCH_SITE_NAMES = ['Kisällinkatu 9', 'Valssikatu 7 C-D'];

/** Kaakelipolulla ja Nuppikujalla käydään vain ma, ke ja pe. */
const MA_KE_PE = 'ma,ke,pe';

/** Kaakelipolun ja Nuppikujan aula 3x/vk; perjantaina aulojen tarkastussiivous */
export const MKP_AULA_NOTE = 'Mattojen imurointi. Perjantaina aulojen tarkastussiivous.';

/** Perjantaisin pestään pyykit Lastupolulla aamulla klo 7–9 (päivä alkaa Lastupolulta). */
export const PYYKINPESU: SeedTask = {
  name: 'Pyykinpesu',
  freq: '1x/vk',
  days: 'pe',
  allowed: 'pe',
  window: '07:00-09:00',
  est: 15,
  notes: 'Kellota oma työ (koneen täyttö ja ripustus), ei koneen pesuaikaa.',
};

/** Vanhan esimerkkilistan kohteet; jos puhelimessa on vain nämä, ne vaihdetaan automaattisesti oikeaan listaan. */
export const EXAMPLE_SITE_NAMES = ['Esimerkkikatu 5', 'Mallitie 12'];

// Oikea kohdelista (10 kohdetta + Kulmakauppa).
export const SEED_SITES: SeedSite[] = [
  {
    name: 'Kaakelipolku 1',
    notes: '3 rappua, 6 kerrosta. Käynnit ma, ke ja pe.',
    tasks: [
      { name: 'Aula', freq: '3x/vk', days: 'ma,ke,pe', allowed: MA_KE_PE, est: 20, notes: MKP_AULA_NOTE },
      { ...PORRASHUONEET, allowed: MA_KE_PE },
      PLUS,
      { name: 'Pesulan siivous', freq: '1x/vk', days: 'ke', allowed: MA_KE_PE, est: 15 },
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesulan siivous', allowed: MA_KE_PE, est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', allowed: MA_KE_PE, est: 30 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', allowed: MA_KE_PE, est: 30 },
    ],
  },
  {
    name: 'Nuppikuja 1',
    notes: '3 rappua, 5 kerrosta. Käynnit ma, ke ja pe.',
    tasks: [
      { name: 'Aula', freq: '3x/vk', days: 'ma,ke,pe', allowed: MA_KE_PE, est: 20, notes: MKP_AULA_NOTE },
      { ...PORRASHUONEET, allowed: MA_KE_PE },
      PLUS,
      { name: 'Irtaimistovarastojen siivous', freq: '1x/vk', allowed: MA_KE_PE, est: 30 },
    ],
  },
  {
    name: 'Kisällinkatu 3 B',
    notes: '1 rappu, 8 kerrosta',
    tasks: [
      aamuAula(10),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 30, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 20 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Valssikatu 2 A-C',
    notes: '3 rappua, 5 kerrosta',
    tasks: [
      aamuAula(20),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 60, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 30 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Valssikatu 2 D-E',
    notes: '2 rappua, 5 kerrosta',
    tasks: [
      aamuAula(15),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 40, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 25 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Valssikatu 7 A-B',
    notes: '2 rappua, 7 kerrosta',
    tasks: [
      aamuAula(15),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 55, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 25 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Valssikatu 7 C-D',
    lunch: true,
    notes: '2 rappua, 5 kerrosta',
    tasks: [
      aamuAula(15),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 40, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 25 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Kisällinkatu 9',
    lunch: true,
    notes: '3 rappua, 5 kerrosta',
    tasks: [
      aamuAula(20),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 60, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 30 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
    ],
  },
  {
    name: 'Lastupolku 4',
    notes: '2 rappua, 5 kerrosta',
    tasks: [
      aamuAula(15),
      { ...PORRASHUONEET, freq: '1x/vk', days: undefined, est: 40, notes: 'Sisältää aulan nihkeäpyyhinnän.' },
      PLUS_WEEKLY,
      { name: 'Pesula ja kuivaushuone', freq: '1x/vk', est: 20 },
      SAUNA,
      SAUNA_PLUS,
      { name: 'Pesulan jaksottainen siivous', freq: 'joka 2. kk', start: 12, linked: 'Pesula ja kuivaushuone', est: 30 },
      { name: 'Irtaimistovarastojen siivous', freq: '1x/kk', est: 25 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', est: 30 },
      PYYKINPESU,
    ],
  },
  {
    name: 'Sorvarinkatu 66',
    notes: 'Käynnit ti ja to',
    tasks: [
      {
        ...PORRASHUONEET,
        freq: '2x/vk',
        days: 'ti,to',
        allowed: 'ti,to',
        est: 45,
        notes: INS_PORRAS_NOTE,
      },
      { ...PLUS, allowed: 'ti,to' },
      { name: 'Kuivaushuone', freq: '1x/vk', allowed: 'ti,to', est: 15 },
      { name: 'Käytävät ja varastot', freq: 'joka 2. vk', anchor: '2026-12-08', allowed: 'ti,to', est: 30 },
      { name: 'Kerhohuoneen siivous', freq: '1x/kk', allowed: 'ti,to', est: 30 },
    ],
  },
  {
    name: 'Kalevan kulmakauppa (toimisto)',
    notes: 'Poikkeuksellinen kohde: joka toinen maanantai aamulla ennen työntekijöitä.',
    tasks: [
      {
        name: 'Toimistosiivous',
        freq: 'joka 2. vk',
        anchor: '2026-11-30',
        days: 'ma',
        allowed: 'ma,ti',
        window: '07:00-09:00',
        substitute: false,
        est: 45,
        notes: 'Toimiston lattioiden ja pöytien pyyhintä sekä toimistoon vievien portaiden pyyhintä. Klo 9 jälkeen kysy ensin, häiritsetkö.',
      },
    ],
  },
];
