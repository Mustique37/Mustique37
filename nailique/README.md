# Nailique, nagelstudio in Gent

Website voor [@nailiquegent](https://www.instagram.com/nailiquegent/), in het Nederlands, Frans en Engels.

> **Dit is een voorstel.** De prijzen komen van de eigen prijslijsten van de studio. De teksten, de kleurnamen en het woordmerk zijn een ontwerp dat de studio nog moet nalezen. Zolang `voorstel: true` in `src/config/studio.ts` staat, vraagt de site aan zoekmachines om haar niet te tonen.

## Het idee

Gent heeft drie torens. Jij hebt er tien. De letters *i*, *l* en *i* in na**ili**que zijn drie nagels, en samen de skyline van de stad.

Het palet is beige, zwart en bruin: beige is altijd de achtergrond, zwart zijn altijd de letters, en bruin is de lak. Kies je een andere lak, dan verandert alleen dat bruin mee.

- **Atelier**: ontwerp je set in 3D, nagel per nagel, met een richtprijs volgens de prijslijst. Delen kan via een link of als beeld voor een story.
- **Behandelingen**: de prijslijst waarop je aantikt wat je wil. Het totaal telt mee.
- **Verzorging**: zes gewoontes, en een planner voor de volgende beurt met een afspraak voor je agenda.
- **Afspraak**: één zin aanvullen, en het bericht staat klaar om in Instagram te plakken.

De nagels worden live getekend met eigen WebGL2-shaders. Er zijn geen stockfoto's, geen cookies, geen trackers en geen bestanden van andere servers.

## Starten

Nodig: Node 22 of nieuwer.

```sh
npm install
npm run dev      # http://localhost:4321
npm run build    # maakt dist/
npm run check    # typecontrole
npm test         # prijzen, ontwerpcodes, talen en contrast
```

## Wat pas je waar aan?

| Wat | Waar |
| --- | --- |
| Een prijs of een behandeling | `src/config/behandelingen.ts`. Prijslijst, totaal, atelier, bericht en zoekgegevens volgen vanzelf |
| Adres, uren, telefoon, ondernemingsnummer, betaalwijzen | `src/config/studio.ts` |
| Teksten | `src/i18n/nl.ts`, `fr.ts` en `en.ts`. Een vergeten vertaling geeft een fout bij `npm run check` |
| Het vaste beige en zwart van de site | `STUDIOKLEUREN` in `src/config/kleuren.ts` |
| De achttien lakken en hun sitekleuren | `KLEUREN` in `src/config/kleuren.ts`. Nieuwe kleuren achteraan toevoegen, dan blijven gedeelde links kloppen. De volgorde op de kleurkaart staat apart in `KLEURKAART` |
| Volgorde van de voorpagina | `src/paginas/Home.astro` |

## Nog te bevestigen door de studio

- [ ] Ondernemingsnummer, naam en adres van de zaak. Die horen op elke zakelijke site.
- [ ] Betaalwijzen. Er staat nu enkel cash, zoals op de prijslijst. Komt er een elektronische betaalwijze bij, vul die dan aan in `betalen` en in de tekst bij "Betalen".
- [ ] Bijwerking. Een set van de studio telt nu zonder toeslag, dus tegen de prijs van de gekozen BIAB of gelverlenging.
- [ ] Is de Russische manicure ook bij de handen inbegrepen? Ze staat enkel op de pedicurelijst.
- [ ] Wat telt als simpele en wat als uitgebreide nail art? Het atelier maakt nu zelf een inschatting (`opDeLijst` in `src/lib/ontwerp.ts`).
- [ ] Duur per behandeling. Die staat niet op de lijst en dus ook niet op de site.
- [ ] De verzorgingstips, de richtweken in de planner en de antwoorden op veelgestelde vragen.
- [ ] Eigen foto's. Er staat bewust geen nagemaakt werk op de site.

Klaar? Zet dan `voorstel` op `false`.

## Online zetten

De map is klaar voor Vercel: kies `nailique` als hoofdmap van het project. `vercel.json` regelt caching en beveiliging. Zet het domein in de omgevingsvariabele `SITE_URL`, bijvoorbeeld `https://www.voorbeeld.be`. Dat adres komt in de sitemap, de deelbeelden en de taalverwijzingen. Elke andere host voor statische bestanden werkt ook, met `npm run build` en de map `dist`.

## Beelden opnieuw maken

Alle beelden komen uit dezelfde shaders als de site. Na een wijziging aan een kleur of vorm:

```sh
npm install --no-save playwright && npx playwright install chromium
npm run beelden                           # nagels in lijsten en stalen, of: npm run beelden -- kaart
npm run hand                              # de hand, model in tools/hand.ts
npm run build && npm run preview          # in een tweede venster
npm run deel -- http://localhost:4321     # icoontjes en deelbeelden
```

## Opbouw

```
src/config     prijzen, kleuren, studiogegevens
src/i18n       teksten per taal en alle adressen
src/lib        rekenen, bericht, ontwerpcode, agenda, contrast
src/lib/gl     de renderer en de shaders
src/scripts    één klasse per 3D-tafereel, gebouwd op podium.ts
src/paginas    de pagina's, src/pages maakt er per taal een adres van
tools          beelden, hand, icoontjes en deelbeelden
```

- **Zwakke of oude toestellen**: een tafereel start pas als het in beeld komt, tekent scherper of grover naar wat het toestel aankan en stopt buiten beeld. Zonder WebGL of zonder JavaScript staat er een vlakke versie.
- **Beweging**: wie in het toestel minder beweging vraagt, krijgt stilstaande beelden. In de voettekst kan het ook met een knop.
- **Taal**: op gsm en tablet staan NL, FR en EN rechtsboven op elke pagina, en groot bovenaan in het menu. De keuze wordt op het toestel onthouden: daarna opent het hoofdadres meteen in die taal. Een gedeelde link opent altijd in de taal van de link.
- **Kleurcontrast**: wordt tijdens het bouwen berekend voor elke lak, en getest met `npm test`.

Lettertypes: [Grenze Gotisch](https://fonts.google.com/specimen/Grenze+Gotisch) en [Familjen Grotesk](https://fonts.google.com/specimen/Familjen+Grotesk), beide onder de SIL Open Font License en mee gehost.
