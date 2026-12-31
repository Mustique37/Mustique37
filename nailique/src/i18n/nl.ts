import type { GroepId, RegelId } from '../config/behandelingen'

export const nl = {
  code: 'nl',
  locale: 'nl-BE',
  naam: 'Nederlands',
  dubbelePunt: ':',
  zonderJs: 'Dit onderdeel heeft JavaScript nodig. Zonder kan het ook: stuur me gewoon een bericht op Instagram,',

  meta: {
    home: {
      titel: 'Nailique | Nagelstudio in Gent',
      over: 'Gent heeft drie torens. Jij hebt er tien. Nagelstudio in Gent voor BIAB, gelverlenging, pedicure en nail art. Ontwerp je set online en boek via Instagram.',
    },
    atelier: {
      titel: 'Atelier: ontwerp je nagels in 3D | Nailique Gent',
      over: 'Kies vorm, lengte, kleur, afwerking en nail art, nagel per nagel. Bewaar je set of stuur ze meteen naar de studio.',
    },
    behandelingen: {
      titel: 'Behandelingen en prijzen | Nailique Gent',
      over: 'Manicure {manicure}, BIAB vanaf {biab}, gelverlenging vanaf {gel}, pedicure vanaf {pedicure}. Tik aan wat je wil en zie meteen wat het samen kost.',
    },
    verzorging: {
      titel: 'Je nagels verzorgen na de afspraak | Nailique Gent',
      over: 'Zes gewoontes die je set langer mooi houden, en een planner voor je volgende beurt.',
    },
    afspraak: {
      titel: 'Afspraak maken | Nailique Gent',
      over: 'Vul één zin aan en stuur hem via Instagram naar nagelstudio Nailique in Gent.',
    },
    privacy: { titel: 'Privacy | Nailique Gent', over: 'Geen cookies, geen trackers. Wat deze site wel onthoudt, en waar.' },
    nietGevonden: { titel: 'Pagina niet gevonden | Nailique Gent', over: 'Deze pagina bestaat niet (meer).' },
  },

  nav: {
    home: 'Home', atelier: 'Atelier', behandelingen: 'Behandelingen', verzorging: 'Verzorging', afspraak: 'Afspraak', privacy: 'Privacy',
    menu: 'Menu', sluit: 'Sluiten', inhoud: 'Naar de inhoud', hoofd: 'Hoofdmenu', taal: 'Taal',
    lampAan: 'Lamp aan', lampUit: 'Lamp uit', lampKlaar: 'Uitgehard. Je mag je hand eruit halen.',
    bewegingUit: 'Beweging stoppen', bewegingAan: 'Beweging starten',
  },

  hero: {
    a: ['Gent heeft', 'drie torens.'],
    b: 'Jij hebt er tien.',
    lead: 'Nagelstudio bij mij thuis in Gent. BIAB, gelverlenging, pedicure en nail art.',
    boek: 'Maak een afspraak',
    ontwerp: 'Ontwerp je set',
    hint: 'En geen twee dezelfde. Tik op een toren en de hele site kleurt mee.',
    alles: 'Lak ze alle tien opnieuw',
  },

  kleurkaart: {
    titel: 'De kleurkaart van Gent',
    intro: 'Achttien lakken, genoemd naar plekken, smaken en koppigheid uit de stad. Draai aan het wiel, de hele site lakt mee.',
    vorige: 'Vorige kleur', volgende: 'Volgende kleur', kies: 'Kies een kleur', gebruik: 'Probeer in het atelier',
  },
  kleuren: {
    cuberdon: ['Cuberdon', 'Paarsrood met een zacht hart. Zoals het neuzeke dat je op de Groentenmarkt koopt en nooit netjes opeet.'],
    azalea: ['Azalea', 'Vol roze. De Gentse azalea is Europees beschermd. Deze kleur mag gewoon mee naar huis.'],
    dullegriet: ['Dulle Griet', 'Fel rood. Genoemd naar het vijf meter lange kanon bij de Vrijdagmarkt. Nooit afgevuurd, altijd bekeken.'],
    patershol: ['Patershol', 'Baksteen en kaarslicht. Een matte terracotta met trapgevel, voor wie graag lang blijft tafelen.'],
    mosterd: ['Mosterd', 'Scherp geel uit de kelders van de Groentenmarkt. Klein potje, groot effect.'],
    draak: ['Draak', 'Goudchroom, zoals de draak die al eeuwen vanop het Belfort over de stad waakt.'],
    waterzooi: ['Waterzooi', 'Romig nude met een dun randje. Comfortfood voor je vingers.'],
    leie: ['Leie', 'Diep groenblauw kattenoog. Het licht glijdt over de nagel zoals ’s avonds over de Graslei.'],
    gravensteen: ['Gravensteen', 'Grijs als twaalfde-eeuwse steen, met een magneetglans die meebeweegt. Stevig, recht, onverstoorbaar.'],
    boekentoren: ['Boekentoren', 'Melkwit parelmoer. De vierde toren van Gent, van Henry van de Velde, in zijn mooiste ochtendlicht.'],
    lamgods: ['Lam Gods', 'Dieprood met bladgoud, naar Van Eyck. En nee, ik weet ook niet waar het gestolen paneel is.'],
    werregaren: ['Werregaren', 'Spuitbusblauw en roze. Geen dag hetzelfde, net als het graffitistraatje.'],
    feesten: ['Gentse Feesten', 'Tien dagen glitter. Je vindt hem in oktober nog terug.'],
    kouter: ['Kouter', 'Zachtroze met bloemen, vers zoals op de zondagse bloemenmarkt.'],
    stropken: ['Stropken', 'Amberkleurig schildpad. Gentenaars heten stroppendragers: koppig en trots. Deze lak ook.'],
    drietorens: ['Drie torens', 'Sint-Niklaas, Belfort en Sint-Baafs, op elke nagel. Subtieler wordt trots niet.'],
    stoverij: ['Stoverij', 'Diepbruin en glanzend, zoals de saus die al sinds vanmorgen staat te pruttelen. Frietjes niet inbegrepen.'],
    overpoort: ['Overpoort', 'Zwart als een nacht in de studentenstraat van Gent. Deze lak blijft langer op dan jij.'],
  } as Record<string, [string, string]>,
  afwerkingen: { glans: 'Hoogglans', mat: 'Mat', chroom: 'Chroom', kattenoog: 'Kattenoog', glitter: 'Glitter', parelmoer: 'Parelmoer', jelly: 'Jelly' } as Record<string, string>,
  arts: {
    effen: 'Effen', french: 'French', microfrench: 'Microfrench', trapgevel: 'Trapgevel', aura: 'Aura', golven: 'Golven', marmer: 'Marmer', chroomlijn: 'Vloeibaar chroom',
    druppels: 'Druppels', bladgoud: 'Bladgoud', azalea: 'Bloemen', steentjes: 'Steentjes', schildpad: 'Schildpad', ombre: 'Ombre', torens: 'Torens', stippen: 'Stippen',
  } as Record<string, string>,

  vormen: {
    titel: 'Welke vorm past bij jou?',
    intro: 'Kies een vorm en trek aan de tip om de lengte te proberen.',
    lengte: 'Lengte',
    lengtes: ['kort', 'medium', 'lang', 'extra lang'],
    namen: { ovaal: 'Ovaal', amandel: 'Amandel', squoval: 'Squoval', vierkant: 'Vierkant', ballerina: 'Ballerina', stiletto: 'Stiletto' } as Record<string, string>,
    uitleg: {
      ovaal: 'Zacht en tijdloos. Geen hoeken om achter te blijven haken, dus hij breekt minder snel.',
      amandel: 'Maakt vingers langer en slanker. Heeft wel wat lengte nodig om mooi toe te lopen.',
      squoval: 'Recht met ronde hoekjes. Voor wie typt, klust, kookt of kinderen draagt.',
      vierkant: 'Strak en grafisch. Op zijn mooist op een lang nagelbed.',
      ballerina: 'Taps met een rechte tip. Vraagt lengte en een stevige opbouw.',
      stiletto: 'De torenspits. Puur show, en altijd opgebouwd met gel of acryl.',
    } as Record<string, string>,
  },

  lagen: {
    titel: 'Onder de glans zitten zes lagen',
    intro: 'Een set lijkt één beweging van de kwast. Dit zit er echt onder.',
    lijst: [
      ['Je eigen nagel', 'Kort gevijld, nagelriemen verzorgd en stofvrij. Zonder goede voorbereiding houdt geen enkele lak.'],
      ['Basislaag', 'Flinterdun. Hecht aan je nagel en buigt mee als jij iets oppakt.'],
      ['Builder', 'De stevigheid. Je eigen nagel kan eronder doorgroeien zonder te scheuren.'],
      ['Kleur', 'Twee dunne lagen in plaats van één dikke. Elke laag gaat apart onder de lamp.'],
      ['Nail art', 'Geschilderd met een penseel van een paar haartjes. Hier wordt het jouw set.'],
      ['Topcoat', 'De glans en het harnas in één. Ook over de rand van de tip, want daar begint slijtage.'],
    ] as [string, string][],
  },

  kaart: {
    titel: 'Wat mag het zijn?',
    alle: 'Stel je beurt samen',
    onder: 'Ik werk vanuit huis in Gent, en betalen doe je cash.',
    vanaf: 'vanaf', inbegrepen: 'inbegrepen', handen: 'Handen', voeten: 'Voeten', met: 'met', en: 'en',
    beideAf: 'mijn nagels en teennagels laten verwijderen',
    rijen: {
      manicure: ['Manicure', 'Nagels in vorm, nagelriemen verzorgd.'],
      biab: ['BIAB', 'Stevige gel op je eigen nagel. Voor nagels die snel splijten.'],
      gel: ['Gelverlenging', 'Meer lengte, opgebouwd met gel en in vorm gevijld.'],
      extras: ['Nail art', 'Chrome, babyboom, French of een schilderijtje.'],
      pedicure: ['Pedicure', 'Zachte voeten, met of zonder kleur.'],
      verwijderen: ['Verwijderen', 'Je oude set er netjes af, van je vingers of je tenen.'],
    } as Record<string, [string, string]>,
    /** [naam op de lijst, naam in een zin] */
    regels: {
      manicure: ['Manicure', 'een manicure'],
      'biab-nude': ['Nude', 'BIAB nude'], 'biab-color': ['Full color', 'BIAB full color'], 'biab-french': ['French', 'BIAB French'],
      'gel-nude': ['Nude', 'een gelverlenging nude'], 'gel-color': ['Full color', 'een gelverlenging full color'], 'gel-french': ['French', 'een gelverlenging French'],
      'x-french': ['French', 'French'], 'x-chrome': ['Chrome', 'chrome'], 'x-babyboom': ['Babyboom', 'babyboom'],
      'x-simpel': ['Simpele nail art', 'simpele nail art'], 'x-uitgebreid': ['Uitgebreide nail art', 'uitgebreide nail art'],
      'bij-eigen': ['Set van Nailique', 'bijwerking, set van Nailique'], 'bij-ander': ['Set van een ander salon', 'bijwerking, set van een ander salon, verwijderen inbegrepen'],
      verwijderen: ['Nagels laten verwijderen', 'mijn nagels laten verwijderen'],
      'voet-soft': ['Soft pedicure', 'een soft pedicure'], 'voet-color': ['Pedicure full color', 'een pedicure full color'],
      'voet-naturel': ['Naturel', 'een pedicure BIAB naturel'], 'voet-french': ['French', 'een pedicure BIAB French'], 'voet-chrome': ['Chrome', 'een pedicure BIAB chrome'],
      eelt: ['Eelt verwijderen', 'eelt verwijderen'],
      'voet-af': ['Teennagels laten verwijderen', 'mijn teennagels laten verwijderen'],
    } as Record<RegelId, [string, string]>,
  },

  instagram: {
    titel: 'Het echte werk staat op Instagram',
    tekst: 'De nagels op deze site zijn met code gelakt. De echte, met de hand, zie je op Instagram.',
    knop: 'Bekijk @nailiquegent',
  },
  oproep: {
    titel: 'Klaar voor je tien torens?',
    tekst: 'Nieuwe klanten zijn welkom. Vul één zin aan, stuur gerust een foto mee van wat je mooi vindt, en je bericht staat klaar voor Instagram.',
    knop: 'Maak een afspraak',
  },

  atelier: {
    titel: 'Het atelier',
    tabs: ['Kleur', 'Nail art', 'Vorm en huid'],
    intro: 'Tik op een nagel of lak ze allemaal samen.',
    alle: 'Alle nagels',
    vingers: ['Wijsvinger', 'Middelvinger', 'Ringvinger', 'Pink', 'Duim'],
    welke: 'Welke nagel?',
    vorm: 'Vorm', lengte: 'Lengte', kleur: 'Kleur', afwerking: 'Afwerking', art: 'Nail art', tweede: 'Kleur van de nail art', huid: 'Huidtint',
    huidtint: 'Huidtint {n} van {totaal}',
    verras: 'Verras me', terug: 'Stap terug', deel: 'Deel je set', bewaar: 'Bewaar beeld', boek: 'Boek deze set',
    richtprijs: 'Richtprijs', richtuitleg: 'Volgens de prijslijst. Of nail art simpel of uitgebreid is, hoor je na je bericht.',
    gekopieerd: 'Link gekopieerd', bewaard: 'Beeld bewaard', mislukt: 'Dat lukte niet. Probeer het nog eens.',
    met: 'met', in: 'in', behalve: 'behalve', accent: ['{n}\u00a0accentnagel', '{n}\u00a0accentnagels'], set: 'Jouw set',
    extra: { wit: 'Wit', zwart: 'Zwart', goud: 'Goud', zilver: 'Zilver' } as Record<string, string>,
    geenGl: 'Je browser kan de 3D-hand niet tonen. Je kan je set wel samenstellen en doorsturen.',
    beeld: 'Een hand rijst op uit een vijver van lak. De nagels tonen je ontwerp.',
  },

  behandelingen: {
    titel: 'Wat mag het zijn?',
    intro: 'Tik aan wat je wil. Je ziet meteen wat het samen kost, en je keuze gaat mee in je bericht.',
    groepen: {
      manicure: ['Manicure', 'Je nagels worden in vorm gevijld en je nagelriemen netjes verzorgd.'],
      biab: ['BIAB', 'Builder in a bottle: een stevige gel op je eigen nagel, die hem beschermt terwijl hij groeit. Je houdt je eigen lengte.'],
      gel: ['Gelverlenging', 'Meer lengte dan je van jezelf hebt, opgebouwd met gel en in vorm gevijld. Hier horen amandel, ballerina en stiletto thuis.'],
      extras: ['Extra’s', 'Komen bovenop BIAB of gelverlenging. Twijfel je of jouw idee simpel of uitgebreid is? Stuur een foto, dan weet je het.'],
      bijwerking: ['Bijwerking', 'Is je set uitgegroeid, dan werk ik ze bij. Kies hierboven BIAB of een gelverlenging en duid hier aan waar je set vandaan komt. Voor een set van een ander salon reken ik een toeslag.'],
      verwijderen: ['Verwijderen', 'Je oude set gaat er voorzichtig af. Trek er nooit zelf aan, want dan komt er een laagje eigen nagel mee.'],
      pedicure: ['Pedicure', 'Voor zachte voeten of voor kleur op je teennagels.'],
      pedicurebiab: ['Pedicure met BIAB', 'Dezelfde stevige gel als op je vingers, maar dan op je teennagels.'],
      eelt: ['Eelt', 'Een extra behandeling bovenop je pedicure. Bij de soft pedicure zit ze er al in.'],
      voetaf: ['Verwijderen', 'De oude gel van je teennagels, met een Russian manicure erbij.'],
    } as Record<GroepId, [string, string]>,
    noten: {
      'voet-soft': 'Verzorgend, met 10 minuten voetmassage. Eelt verwijderen is inbegrepen.',
      'voet-af': 'Russian manicure inbegrepen.',
      'bij-ander': 'Verwijderen inbegrepen.',
      'x-babyboom': 'Een French zonder lijn: roze dat zacht overloopt in wit.',
    } as Partial<Record<RegelId, string>>,
    wacht: 'Kies eerst BIAB of gelverlenging', wachtVoet: 'Kies eerst een pedicure',
    samen: 'Samen', boek: 'Zet in mijn bericht', wis: 'Wis alles', ontwerp: 'Ontwerp je set',
    cash: 'Betalen doe je cash. Breng het bedrag dus mee.',
    vragen: {
      titel: 'Goed om te weten',
      lijst: [
        ['Waar moet ik zijn?', 'Ik werk vanuit huis, in Gent. Het adres krijg je via Instagram, samen met je afspraak.'],
        ['Mag ik een inspiratiefoto doorsturen?', 'Heel graag. Stuur ze via Instagram, of maak je set in het atelier en stuur de link mee.'],
        ['Hoe betaal ik?', 'Cash. Met de prijslijst hierboven weet je vooraf hoeveel je moet meebrengen.'],
        ['Wat is het verschil tussen BIAB en een gelverlenging?', 'BIAB maakt je eigen nagel sterker en laat de lengte zoals ze is. Een gelverlenging bouwt er lengte bij. Splijten je nagels snel, dan is BIAB vaak genoeg.'],
        ['Hoe lang blijft een set mooi?', 'BIAB en gel blijven gemiddeld drie tot vier weken mooi. Hoe snel je nagels groeien, telt zwaarder dan het merk van de gel.'],
        ['Wat is een Russian manicure?', 'Een manicure zonder water. De nagelriem wordt droog en heel precies verzorgd met een fijne elektrische vijl, tot vlak tegen de nagel.'],
        ['Gaan mijn nagels kapot van gel?', 'Schade komt bijna altijd van te hard vijlen of van lospeuteren. Laat een oude set dus altijd verwijderen en trek er nooit zelf aan.'],
        ['Zit er TPO in de producten?', 'TPO is sinds 1 september 2025 verboden in cosmetica in de hele Europese Unie, ook voor gebruik in nagelstudio’s. Wil je weten welke producten ik gebruik, vraag het gerust.'],
        ['Ik heb al eens gereageerd op gel. Kan het nog?', 'Zeg het zeker voor je boekt. Een allergie voor acrylaten geeft roodheid, jeuk, kloofjes of nagels die loskomen, en ze gaat meestal niet meer over. Laat je eerst testen bij een huidarts.'],
      ] as [string, string][],
    },
  },

  verzorging: {
    titel: 'Zo blijven ze mooi',
    intro: 'Een set is zo sterk als wat je er thuis mee doet. Zes gewoontes volstaan.',
    tips: [
      ['De eerste dag rustig', 'Geen sauna, bubbelbad of lange afwas in de eerste 24 uur. Hitte en stoom zijn niet goed voor een verse set.'],
      ['Olie, elke avond', 'Eén druppel nagelriemolie per hand, even inmasseren. Droge nagels breken, soepele buigen.'],
      ['Handschoenen aan', 'Poetsen en afwassen doe je met handschoenen. Schoonmaakmiddel maakt de glans dof en je huid droog.'],
      ['Nagels zijn geen gereedschap', 'Blikjes, stickers en pakjes open je met iets anders. Je sleutel, bijvoorbeeld.'],
      ['Nooit peuteren', 'Komt er een hoekje los, laat het herstellen. Wie trekt, trekt een laagje eigen nagel mee.'],
      ['Haakje? Vijlen', 'Vijl in één richting met een fijne vijl. Knippen geeft barsten.'],
    ] as [string, string][],
    let: {
      titel: 'Laat het nakijken als',
      lijst: [
        'er een nagel loskomt, want daaronder blijft vocht zitten',
        'de huid rond je nagels rood wordt, jeukt of blaasjes krijgt',
        'een nagel pijn doet of van kleur verandert',
      ],
      tekst: 'Bij roodheid, jeuk of blaasjes stop je met gel en ga je langs bij je huisarts of een huidarts. Dat is geen klusje voor een nagelstudio.',
    },
    planner: {
      titel: 'Wanneer is je volgende beurt?',
      intro: 'Vul in wat je liet doen en wanneer. Je krijgt een richtweek terug, klaar voor je agenda.',
      opties: { biab: 'BIAB', gel: 'Gelverlenging', pedicure: 'Pedicure', pedicurebiab: 'Pedicure met BIAB' } as Partial<Record<GroepId, string>>,
      wat: 'Wat liet je doen?', wanneer: 'Op welke dag?',
      uitkomst: 'Boek je volgende beurt tussen {van} en {tot}.',
      voorbij: 'Je bent al over tijd. Stuur vandaag een bericht, dan is het snel weer in orde.',
      agenda: 'Zet in je agenda', boek: 'Vraag meteen een afspraak',
      groei: 'Zie je nagel groeien', na: ['Meteen erna', 'Na 1 week', 'Na {n} weken'],
      ics: 'Nagels laten bijwerken bij Nailique',
    },
  },

  afspraak: {
    titel: 'Vul de zin aan',
    intro: 'Er rolt een bericht uit dat je zelf verstuurt via Instagram.',
    zin: {
      begin: 'Dag Nailique! Ik ben', naam: 'je naam', wil: 'en ik wil graag', enVoet: 'en', liefst: 'Het liefst kom ik', vanaf: 'vanaf', nu: 'Op mijn nagels zit nu', punt: '.', leeg: 'een afspraak',
    },
    geenHanden: 'niets voor mijn handen', geenVoeten: 'niets voor mijn voeten', erbij: 'Met iets extra?',
    bijWacht: 'Voor een bijwerking kies je hierboven eerst BIAB of een gelverlenging.',
    velden: { naam: 'Je naam', handen: 'Voor je handen', voeten: 'Voor je voeten', dag: 'Dag', moment: 'Moment', datum: 'Vanaf welke datum', nu: 'Wat zit er nu op je nagels?', extra: 'Nog iets dat ik moet weten?', extraHulp: 'Een allergie, een speciale gelegenheid, een inspiratiefoto die volgt.' },
    dagen: ['eender welke dag', 'op maandag', 'op dinsdag', 'op woensdag', 'op donderdag', 'op vrijdag', 'op zaterdag', 'op zondag'],
    momenten: ['eender wanneer', 'in de voormiddag', 'in de namiddag', '’s avonds'],
    toestand: ['niets', 'gewone lak', 'gellak', 'BIAB of gel', 'acryl'],
    ontwerp: 'Mijn ontwerp:', prijs: 'Volgens je prijslijst kom ik uit op {prijs}.', jouwSet: 'Je set uit het atelier gaat mee', zonder: 'Laat weg', maakSet: 'Voeg een ontwerp toe',
    bericht: 'Je bericht', ondertekend: 'Vul je naam in, dan is je bericht klaar.',
    hint: 'Je bericht wordt gekopieerd en Instagram gaat open. Daar plak je het in het gesprek.',
    verstuur: 'Kopieer en open Instagram', kopieer: 'Enkel kopiëren', deel: 'Deel via een andere app',
    gekopieerd: 'Gekopieerd. Plak het in het gesprek met @nailiquegent, voeg eventueel een foto toe en druk op verzenden.',
    kopieerZelf: 'Kopiëren lukte niet automatisch. Selecteer het bericht en kopieer het zelf.',
    weten: 'Voor je komt',
    feiten: [
      ['Waar', 'Bij mij thuis in Gent. Het adres krijg je via Instagram, samen met je afspraak.'],
      ['Betalen', 'Cash.'],
      ['Inspiratie', 'Stuur gerust foto’s door van wat je mooi vindt.'],
      ['Eerste keer?', 'Nieuwe klanten zijn welkom.'],
    ] as [string, string][],
    adres: 'Adres', uren: 'Uren',
    dagnamen: ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'],
  },

  privacy: {
    titel: 'Privacy, kort en duidelijk',
    delen: [
      ['Deze site verzamelt niets', 'Er zijn geen cookies, geen bezoekersstatistieken en geen ingesloten inhoud van andere bedrijven. Lettertypes en beelden komen van de site zelf.'],
      ['Wat je browser onthoudt', 'Kies je een taal of een kleur, zet je beweging uit of maak je een set, dan bewaart je eigen browser die keuze. Dat blijft op je toestel. Wis de sitegegevens in je browser en het is weg.'],
      ['Je bericht', 'Het bericht voor je afspraak wordt in je browser samengesteld. Het vertrekt pas als jij het in Instagram verstuurt. Vanaf dan gelden ook de voorwaarden van Instagram.'],
      ['Hosting', 'Zoals elke website draait deze site op een server. De hostingpartij houdt kort technische gegevens bij, zoals je IP-adres, om misbruik tegen te gaan.'],
      ['Je rechten', 'Je mag vragen welke gegevens de studio over je heeft, bijvoorbeeld uit jullie gesprek, en ze laten verbeteren of wissen. Kom je er samen niet uit, dan kan je terecht bij de Gegevensbeschermingsautoriteit, Drukpersstraat 35, 1000 Brussel.'],
    ] as [string, string][],
    verantwoordelijke: 'Verantwoordelijke',
  },

  nietGevonden: {
    titel: 'Oei, gebroken nagel',
    tekst: 'Deze pagina is afgebroken. Geen paniek, dat is zo hersteld.',
    knop: 'Terug naar het begin',
  },

  voet: {
    studio: 'Nagelstudio in Gent',
    kleur: 'Deze site draagt vandaag', veranderen: 'Kies een andere kleur',
    ondernemingsnummer: 'Ondernemingsnummer', aanvullen: 'nog aan te vullen',
    voorstel: 'Dit is een voorstel. De prijzen komen van de prijslijst van de studio, de kleurnamen en teksten zijn nog na te lezen.',
  },
}

export type Teksten = typeof nl
