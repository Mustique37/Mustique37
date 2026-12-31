/** Controleert prijzen, ontwerpcodes, talen en kleurcontrast. Draaien met: npm test */
import assert from 'node:assert/strict'
import test from 'node:test'
import { GROEPEN } from '../src/config/behandelingen'
import { KLEUREN, NACHT } from '../src/config/kleuren'
import { PADEN, TAALCODES, TALEN, url, type Pagina } from '../src/i18n'
import { ics } from '../src/lib/agenda'
import { maakBericht } from '../src/lib/bericht'
import { afstand, contrast } from '../src/lib/contrast'
import { REGELS, opgekuist, status, totaal, wissel, type Keuze } from '../src/lib/keuze'
import { willekeurigeLak } from '../src/lib/lak'
import { ARTS } from '../src/lib/gl/renderer'
import { BEGIN, TWEEDE, WIT, beschrijf, beschrijfKort, codeer, decodeer, metZichtbareArt, opDeLijst, verras } from '../src/lib/ontwerp'
import { rollen } from '../src/lib/tokens'

const verrassingen = Array.from({ length: 400 }, () => verras(BEGIN))

test('per paar handen telt één basis: de laatst gekozen', () => {
  assert.deepEqual(opgekuist(['biab-nude', 'gel-french']), ['gel-french'])
  assert.deepEqual(opgekuist(['gel-french', 'voet-soft', 'biab-nude']), ['biab-nude', 'voet-soft'])
})
test('extra’s wachten op een basis en vallen mee weg', () => {
  assert.equal(status([], 'x-chrome'), 'wacht')
  assert.deepEqual(opgekuist(['x-chrome']), [])
  const keuze = wissel(wissel([], 'biab-nude'), 'x-chrome')
  assert.equal(totaal(keuze), REGELS['biab-nude'].prijs + REGELS['x-chrome'].prijs)
  assert.deepEqual(wissel(keuze, 'biab-nude'), [])
})
test('wat al in de prijs zit, wordt niet nog eens gerekend', () => {
  assert.equal(status(['gel-french'], 'x-french'), 'inbegrepen')
  assert.deepEqual(opgekuist(['gel-french', 'x-french']), ['gel-french'])
  assert.equal(status(['voet-soft'], 'eelt'), 'inbegrepen')
  assert.deepEqual(opgekuist(['voet-soft', 'eelt']), ['voet-soft'])
})
test('simpele en uitgebreide nail art sluiten elkaar uit', () => {
  assert.deepEqual(opgekuist(['gel-nude', 'x-simpel', 'x-uitgebreid']), ['gel-nude', 'x-uitgebreid'])
  assert.deepEqual(opgekuist(['gel-nude', 'x-uitgebreid', 'x-simpel']), ['gel-nude', 'x-simpel'])
})
test('een bijwerking hoort bij BIAB of gel, en enkel een set van een ander salon krijgt een toeslag', () => {
  for (const id of ['bij-eigen', 'bij-ander'] as const) {
    for (const keuze of [[], ['manicure'], ['voet-naturel']] as const) assert.equal(status([...keuze], id), 'wacht')
    assert.deepEqual(opgekuist([id]), [])
    assert.deepEqual(wissel(['gel-nude', id], 'manicure'), ['manicure'])
  }
  assert.equal(totaal(wissel(['biab-color'], 'bij-eigen')), REGELS['biab-color'].prijs)
  assert.equal(totaal(wissel(['gel-nude'], 'bij-ander')), REGELS['gel-nude'].prijs + 20)
})
test('een eigen set wordt bijgewerkt of verwijderd, nooit allebei', () => {
  let keuze = wissel(['biab-nude'], 'verwijderen')
  for (const id of ['bij-eigen', 'verwijderen', 'bij-eigen'] as const) {
    keuze = wissel(keuze, id)
    assert.deepEqual(keuze, ['biab-nude', id])
  }
})
test('bij een set van een ander salon is verwijderen inbegrepen', () => {
  const keuze = wissel(wissel(['biab-nude'], 'verwijderen'), 'bij-ander')
  assert.deepEqual(keuze, ['biab-nude', 'bij-ander'])
  assert.equal(status(keuze, 'verwijderen'), 'inbegrepen')
  assert.deepEqual(wissel(keuze, 'verwijderen'), keuze)
  assert.equal(totaal(keuze), REGELS['biab-nude'].prijs + 20)
  assert.equal(status(wissel(keuze, 'bij-ander'), 'verwijderen'), 'kan')
  assert.equal(status(keuze, 'voet-af'), 'kan')
})
test('nagels en teennagels laten verwijderen kan zonder andere behandeling', () => {
  for (const id of ['verwijderen', 'voet-af'] as const) assert.equal(totaal(opgekuist([id])), 20)
  assert.deepEqual(opgekuist(['voet-af', 'verwijderen']), ['verwijderen', 'voet-af'])
  assert.equal(totaal(['verwijderen', 'voet-af']), 40)
})
test('elke regel heeft een prijs en een naam in elke taal', () => {
  for (const regel of GROEPEN.flatMap((g) => g.regels)) {
    assert.ok(regel.prijs > 0 || regel.id === 'bij-eigen', regel.id)
    for (const taal of TAALCODES) assert.ok(TALEN[taal].kaart.regels[regel.id]?.every(Boolean), `${taal} ${regel.id}`)
  }
})

test('een ontwerp overleeft de deelbare link', () => {
  for (const o of [BEGIN, ...verrassingen]) assert.deepEqual(decodeer(codeer(o)), o)
})
test('een link van voor de bruine en zwarte lak toont nog altijd hetzelfde ontwerp', () => {
  assert.equal(beschrijf(decodeer('181f20gd0e0d0a1f20gf20g')!, TALEN.nl), 'Amandel, lang. Drie torens chroom, behalve middelvinger: Kouter met torens in Cuberdon, ringvinger: Kouter met bloemen in Azalea')
  // de volgorde waarin kleuren al gedeeld zijn; nieuwe komen erachter
  assert.deepEqual(KLEUREN.slice(0, 18).map((k) => k.id), ['cuberdon', 'azalea', 'dullegriet', 'patershol', 'mosterd', 'draak', 'waterzooi', 'leie', 'gravensteen', 'boekentoren', 'lamgods', 'werregaren', 'feesten', 'kouter', 'stropken', 'drietorens', 'stoverij', 'overpoort'])
  assert.deepEqual(TWEEDE.map((k) => k.id), [...KLEUREN.slice(0, 16).map((k) => k.id), 'wit', 'zwart', 'goud', 'zilver', 'stoverij'])
})
test('een kapotte link geeft geen half ontwerp', () => {
  for (const code of ['', 'abc', 'zzzzzzz', `${codeer(BEGIN)}0`, '<script>', null, undefined]) assert.equal(decodeer(code), null)
})
test('elk ontwerp past op de prijslijst', () => {
  for (const o of verrassingen) {
    const lijst = opDeLijst(o)
    assert.equal(lijst.filter((id) => REGELS[id].groep.soort === 'basis').length, 1)
    assert.ok(totaal(lijst) >= 40 && totaal(lijst) <= 90, `${codeer(o)} kost ${totaal(lijst)}`)
  }
})
test('de korte omschrijving blijft kort', () => {
  for (const taal of TAALCODES) for (const o of verrassingen) assert.ok(beschrijfKort(o, TALEN[taal]).length <= 100, beschrijfKort(o, TALEN[taal]))
})

test('het bericht bevat naam, behandeling, ontwerp en prijs', () => {
  for (const taal of TAALCODES) {
    const t = TALEN[taal]
    const bericht = maakBericht({ naam: 'Lotte', keuze: ['gel-color', 'x-chrome'], dag: 1, moment: 1, vanaf: '2027-01-19', nu: 0, extra: '', ontwerp: { tekst: beschrijf(BEGIN, t), link: 'https://voorbeeld.be/#set=1' } }, t)
    for (const deel of ['Lotte', t.kaart.regels['gel-color'][1], t.kaart.regels['x-chrome'][1], '19', 'https://voorbeeld.be/#set=1', '60']) assert.ok(bericht.includes(deel), `${taal}: ${deel}\n${bericht}`)
    assert.doesNotMatch(bericht, /undefined|NaN|[{}]/)
  }
})

test('het bericht zegt of een bijwerking een set van Nailique of van een ander salon is', () => {
  for (const taal of TAALCODES) {
    const t = TALEN[taal]
    const bericht = (bij: 'bij-eigen' | 'bij-ander') => maakBericht({ naam: 'Lotte', keuze: ['biab-color', 'x-chrome', bij, 'voet-soft'], dag: 0, moment: 0, vanaf: '', nu: 3, extra: '' }, t)
    for (const [bij, prijs] of [['bij-eigen', '100'], ['bij-ander', '120']] as const) for (const deel of [`(${t.kaart.regels[bij][1]})`, t.afspraak.toestand[3], prijs]) assert.ok(bericht(bij).includes(deel), `${taal}: ${deel}\n${bericht(bij)}`)
  }
})

test('het bericht vraagt om verwijderen in één zin, en zwijgt over de vingers als het enkel om de tenen gaat', () => {
  for (const taal of TAALCODES) {
    const t = TALEN[taal]
    const bericht = (keuze: Keuze, nu = 0) => maakBericht({ naam: 'Lotte', keuze, dag: 0, moment: 0, vanaf: '', nu, extra: '' }, t)
    const [vingers, tenen] = [t.kaart.regels.verwijderen[1], t.kaart.regels['voet-af'][1]]
    const samen = bericht(['verwijderen', 'voet-af'], 3)
    assert.ok(samen.includes(t.kaart.beideAf) && samen.includes('40'), samen)
    assert.ok(!samen.includes(`${vingers} ${t.kaart.en} ${tenen}`), samen)
    assert.ok(bericht(['voet-af']).includes(tenen) && !bericht(['voet-af']).includes(t.afspraak.zin.nu), bericht(['voet-af']))
    for (const [keuze, nu] of [[['voet-af'], 2], [['verwijderen'], 2], [['biab-nude', 'voet-af'], 0], [[], 0]] as [Keuze, number][]) assert.ok(bericht(keuze, nu).includes(t.afspraak.zin.nu), bericht(keuze, nu))
  }
})

const teksten = (v: unknown, pad = ''): [string, string][] =>
  typeof v === 'string' ? [[pad, v]] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, w]) => teksten(w, `${pad}.${k}`)) : []
test('de drie talen hebben dezelfde teksten, zonder lange streepjes', () => {
  const sleutels = teksten(TALEN.nl).map(([k]) => k).sort()
  for (const taal of TAALCODES) {
    const alle = teksten(TALEN[taal])
    assert.deepEqual(alle.map(([k]) => k).sort(), sleutels, taal)
    for (const [k, tekst] of alle) assert.doesNotMatch(tekst, /[\u2013\u2014]| {2}/, `${taal}${k}`)
  }
  for (const [k, tekst] of teksten(TALEN.fr)) assert.doesNotMatch(tekst, / [;:!?»]/, `gewone spatie in fr${k}`)
})
test('elke pagina heeft in elke taal een eigen adres', () => {
  const adressen = (Object.keys(PADEN) as Pagina[]).flatMap((p) => TAALCODES.map((taal) => url(p, taal)))
  assert.equal(new Set(adressen).size, adressen.length)
  for (const a of adressen) assert.match(a, /^\/(?:[a-z-]+\/)*$/)
})

test('tekst is leesbaar in elk van de achttien lakken en onder de lamp', () => {
  assert.equal(KLEUREN.length, 18)
  for (const { id, site } of [...KLEUREN, { id: 'lamp', site: NACHT }]) {
    const k = rollen(site)
    const paren = [['inkt', 'grond'], ['zacht', 'grond'], ['inkt', 'wand'], ['zacht', 'wand'], ['op-diep', 'diep'], ['zacht-diep', 'diep'], ['zacht-inkt', 'inkt'], ['op-accent', 'accent'], ['op-accent-inkt', 'accent-inkt']] as const
    for (const [voor, achter] of paren) assert.ok(contrast(k[voor], k[achter]) >= 4.5, `${id}: ${voor} op ${achter} is ${contrast(k[voor], k[achter]).toFixed(2)}`)
    assert.ok(contrast(k.accent, k.grond) >= 3, `${id}: accent op grond`)
    assert.ok(afstand(k['accent-inkt'], k.inkt) >= 0.13, `${id}: knop valt weg op een licht vlak`)
  }
})
test('elke lak geeft de site een eigen achtergrond', () => {
  for (const p of KLEUREN) for (const q of KLEUREN) if (p !== q) assert.ok(afstand(p.site.grond, q.site.grond) >= 0.035, `${p.id} lijkt te hard op ${q.id}`)
})
test('nagels komen los van de wand, ook als de site dezelfde lak draagt', () => {
  for (const { id, hex, site } of KLEUREN) assert.ok(afstand(hex, site.wand) >= 0.13, `${id}: ${afstand(hex, site.wand).toFixed(3)}`)
})
test('nail art valt nooit weg in de lak die je kiest', () => {
  const nagel = (kleur: number, tweede: number, art: (typeof ARTS)[number]) => metZichtbareArt({ kleur, afwerking: 0, art: ARTS.indexOf(art), tweede })
  KLEUREN.forEach((k, kleur) => TWEEDE.forEach((_, tweede) => {
    const { hex } = TWEEDE[nagel(kleur, tweede, 'azalea').tweede]
    assert.ok(afstand(hex, k.hex) >= 0.075, `${k.id}: ${hex} op ${k.hex}`)
  }))
  // witte tippen op lichtroze horen bij French, en zonder nail art verandert er niets
  const kouter = KLEUREN.findIndex((k) => k.id === 'kouter')
  assert.equal(nagel(kouter, WIT, 'french').tweede, WIT)
  assert.equal(nagel(kouter, kouter, 'effen').tweede, kouter)
})
test('een nieuwe toren valt op tegen de site, en geeft ze bij een tik een andere kleur', () => {
  for (const site of KLEUREN) {
    const lakken = Array.from({ length: 300 }, () => willekeurigeLak(site).lak)
    assert.ok(new Set(lakken).size >= 8, `${site.id}: maar ${new Set(lakken).size} lakken`)
    for (const lak of lakken) {
      assert.ok(afstand(lak.hex, site.site.grond) >= 0.16, `${lak.id} valt weg op ${site.id}`)
      assert.ok(afstand(lak.site.grond, site.site.grond) >= 0.1, `van ${site.id} naar ${lak.id} zie je amper`)
    }
  }
})

test('de agenda telt de laatste dag mee, ook over een maandgrens', () => {
  const bestand = ics('Nagels, bij Nailique', new Date(2027, 0, 25), new Date(2027, 0, 31), 'https://voorbeeld.be/')
  assert.match(bestand, /DTSTART;VALUE=DATE:20270125\r\n/)
  assert.match(bestand, /DTEND;VALUE=DATE:20270201\r\n/)
  assert.match(bestand, /SUMMARY:Nagels\\, bij Nailique\r\n/)
})
