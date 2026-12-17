# Siivoushommat (demo)

Puhelimeen asennettava työkalu porrassiivoukseen. Se näyttää, mitä missäkin kohteessa on tällä viikolla ja tässä kuussa tekemättä, kellottaa käynnit ja tehtävät, ja ehdottaa päivän reitin ja aikataulun kertyneen datan perusteella.

Tein sovelluksen omaan siivoustyöhöni, ja se on päivittäisessä käytössä. **Tämä repo on julkinen demoversio:** kohteet, osoitteet, sijainnit ja kirjaukset ovat keksittyjä. Ensimmäisellä avauksella sovellus luo noin kuuden viikon keksityn työhistorian, jotta näkymissä on jotain katsottavaa.

**Demo:** https://robertovit.github.io/siivoushommat-demo/ (tiedot tallentuvat vain omaan selaimeesi)

| Tänään | Viikko | Kohteet | Tilastot |
| --- | --- | --- | --- |
| ![Tänään](docs/tanaan.png) | ![Viikko](docs/viikko.png) | ![Kohteet](docs/kohteet.png) | ![Tilastot](docs/tilastot.png) |

## Mitä se tekee

- **Tänään:** päivän reitti kartalla ja ehdotettu järjestys. Käynti alkaa kohteessa, tehtävää napauttamalla kello käy, ja suunnitelma lasketaan uudelleen jokaisen muutoksen jälkeen. Yläpalkki kertoo, jääkö aikaa vai venyykö päivä.
- **Viikko ja kuukausi:** kaikki kohteet ja työt, tehty/vaadittu ja rästit.
- **Kohteet:** tiheydet (3x/vk, joka 2. vk, 1x/kk, joka 30 pv …), tavalliset ja sallitut päivät, linkitetyt työt, aikaikkunat ja kestoarviot.
- **Tilastot:** mihin päivä meni (tehtävät, muu aika, siirtymät, tauot), tehtävien kestot ja historia.
- **Asetukset:** työaika, tauot, tavoitekuorma, loma- ja sairaspäivät, lisätyöt ja varmuuskopio JSON-tiedostona.

## Suunnittelija

Päivän ehdotus on puhtaina funktioina hakemistossa [`src/scheduler`](src/scheduler), ja se on testattu Vitestillä.

- Viikon kerrat ratkaisevat: väliin jäänyt kerta nousee seuraavalle sallitulle päivälle rästinä. Viimeisen mahdollisuuden työ ei siirry.
- Arkipyhänä 2–3x/vk-työt jäävät väliin ja 1x/vk-työt siirtyvät. Loma- ja sairaspäivinä tuuraaja hoitaa, ellei työlle ole sanottu toisin.
- Kevyenä päivänä ehdotetaan töitä etuajassa. Ylikuormassa joustavat työt siirtyvät, reitin sivussa olevat ensin.
- Kestoarvio on viimeisten kellotusten mediaani (suunnittelussa 70. persentiili). Siirtymäajat, käyntien muu aika, taukojen pituus ja kohteiden tavallinen järjestys opitaan kellotuksista.
- Reitti optimoidaan kävelymatkoilla (Digitransitin kävelyreitit), ja lounas sijoitetaan kohteeseen, jossa on mikro.

## Tekniikka

- Vite, React 19 ja TypeScript, asennettava PWA (vite-plugin-pwa), toimii ilman verkkoa
- Tiedot vain laitteessa: IndexedDB (Dexie), ei taustapalvelua
- Kartta: MapLibre GL ja OpenFreeMap (3D-rakennukset)
- Testit: Vitest ja fake-indexeddb

## Kehitys

```bash
npm install
npm run dev
npm test
npm run build
```

Kohdelista ladataan ensimmäisellä käynnistyksellä tiedostosta [`src/data/seed.ts`](src/data/seed.ts), ja keksitty työhistoria tehdään tiedostossa [`src/demo/history.ts`](src/demo/history.ts).
