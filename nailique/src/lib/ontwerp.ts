import { KLEUREN, kleurVan } from '../config/kleuren'
import type { RegelId } from '../config/behandelingen'
import type { Teksten } from '../i18n'
import { afstand } from './contrast'
import { opgekuist, type Keuze } from './keuze'
import { ARTS, FINISHES, SHAPE_KEYS, hexToLinear, type Art, type NailSpec } from './gl/renderer'

/** Kleuren die enkel voor nail art dienen. */
export const EXTRA = [{ id: 'wit', hex: '#FFFFFF' }, { id: 'zwart', hex: '#17121A' }, { id: 'goud', hex: '#EFBF4A' }, { id: 'zilver', hex: '#D3D7E0' }] as const
/** Kleuren van de nail art. De volgorde zit in de deelbare code: eerst de zestien van het begin, dan de extra’s, dan wat er later bij komt. */
export const TWEEDE: readonly { id: string; hex: string }[] = [...KLEUREN.slice(0, 16), ...EXTRA, kleurVan('stoverij')]
export const WIT = TWEEDE.findIndex((k) => k.id === 'wit')
export const HUID = ['#F7D6C3', '#EDC0A3', '#DBA27F', '#BB7F5A', '#8C583A', '#593623']
export const LENGTES = 13

export interface Lak { kleur: number; afwerking: number; art: number; tweede: number }
/** Vorm en lengte gelden voor de hele hand, de lak per vinger (wijs, midden, ring, pink, duim). */
export interface Ontwerp { vorm: number; lengte: number; huid: number; nagels: Lak[] }

const idx = (id: string) => KLEUREN.findIndex((k) => k.id === id)
const lak = (kleur: string, art: Art = 'effen', tweede = 'wit', afwerking: (typeof FINISHES)[number] = 'glans'): Lak =>
  ({ kleur: idx(kleur), afwerking: FINISHES.indexOf(afwerking), art: ARTS.indexOf(art), tweede: TWEEDE.findIndex((t) => t.id === tweede) })

export const BEGIN: Ontwerp = {
  vorm: 1, lengte: 8, huid: 1,
  nagels: [lak('drietorens', 'effen', 'wit', 'chroom'), lak('kouter', 'torens', 'cuberdon'), lak('kouter', 'azalea', 'azalea'), lak('drietorens', 'effen', 'wit', 'chroom'), lak('drietorens', 'effen', 'wit', 'chroom')],
}

/* Deelbare code: vorm, lengte, huid en dan vier tekens per nagel (of één keer vier als ze gelijk zijn).
   Nieuwe kleuren, afwerkingen of nail art altijd achteraan toevoegen, dan blijven oude links kloppen. */
const TEKENS = '0123456789abcdefghijklmnopqrstuvwxyz'
const maten = [KLEUREN.length, FINISHES.length, ARTS.length, TWEEDE.length]
const alsRij = (n: Lak) => [n.kleur, n.afwerking, n.art, n.tweede]
export const gelijk = (p: Lak, q: Lak) => alsRij(p).every((v, i) => v === alsRij(q)[i])

export function codeer(o: Ontwerp) {
  const nagels = o.nagels.map((n) => alsRij(n).map((v) => TEKENS[v]).join(''))
  return [o.vorm, o.lengte, o.huid].map((v) => TEKENS[v]).join('') + (nagels.every((n) => n === nagels[0]) ? nagels[0] : nagels.join(''))
}
export function decodeer(code: string | null | undefined): Ontwerp | null {
  if (!code || !/^(?:[0-9a-z]{7}|[0-9a-z]{23})$/.test(code)) return null
  const v = [...code].map((c) => TEKENS.indexOf(c))
  const [vorm, lengte, huid] = v
  if (vorm >= SHAPE_KEYS.length || lengte >= LENGTES || huid >= HUID.length) return null
  const nagels: Lak[] = []
  for (let i = 0; i < 5; i++) {
    const s = v.slice(3 + (v.length > 7 ? i * 4 : 0)).slice(0, 4)
    if (s.some((x, j) => x >= maten[j])) return null
    nagels.push({ kleur: s[0], afwerking: s[1], art: s[2], tweede: s[3] })
  }
  return { vorm, lengte, huid, nagels }
}

export const alsSpec = (n: Lak, o: Ontwerp, i: number, len: number): NailSpec => ({
  shape: SHAPE_KEYS[o.vorm], len,
  a: hexToLinear(KLEUREN[n.kleur].hex), b: hexToLinear(TWEEDE[n.tweede].hex),
  finish: FINISHES[n.afwerking], art: ARTS[n.art],
  seed: [0.34, 0.3, 0.21, 0.62, 0.48][i],
})

export const kopie = (o: Ontwerp): Ontwerp => ({ ...o, nagels: o.nagels.map((n) => ({ ...n })) })
/** De lak die de meeste nagels dragen. */
export const hoofdlak = (o: Ontwerp) =>
  [...o.nagels].sort((p, q) => o.nagels.filter((n) => gelijk(n, q)).length - o.nagels.filter((n) => gelijk(n, p)).length)[0]

/** De nail-artkleur die het dichtst bij deze kleur ligt. */
export function dichtsteTweede(hex: string) {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const d = rgb(hex)
  const af = TWEEDE.map((k) => rgb(k.hex).reduce((s, v, i) => s + (v - d[i]) ** 2, 0))
  return af.indexOf(Math.min(...af))
}
/** Nail art in (bijna) de kleur van de lak zelf zie je niet. Dan neemt ze de tekenkleur die bij die lak hoort. */
export const metZichtbareArt = (n: Lak): Lak =>
  metTweede(n.art) && afstand(TWEEDE[n.tweede].hex, KLEUREN[n.kleur].hex) < 0.075 ? { ...n, tweede: dichtsteTweede(KLEUREN[n.kleur].art) } : n

/** Een kloppend toevalsontwerp: rustige basis, een of twee accentnagels in dezelfde kleurenfamilie. */
export function verras(vorig: Ontwerp): Ontwerp {
  const kies = <T,>(rij: readonly T[]) => rij[Math.floor(Math.random() * rij.length)]
  const basis = kies(KLEUREN.map((_, i) => i).filter((i) => i !== hoofdlak(vorig).kleur))
  const zacht = KLEUREN.map((k, i) => (k.nude || k.id === 'boekentoren' ? i : -1)).filter((i) => i >= 0 && i !== basis)
  const eigen = FINISHES.indexOf(KLEUREN[basis].finish)
  const glans = FINISHES.indexOf('glans')
  const rust: Lak = { kleur: basis, afwerking: Math.random() < 0.6 ? eigen : glans, art: 0, tweede: WIT }
  const licht = !!KLEUREN[basis].nude
  const accent: Lak = { kleur: kies(zacht), afwerking: glans, art: 1 + Math.floor(Math.random() * (ARTS.length - 1)), tweede: licht ? kies([0, 2, 7, 12, 17, 18, 20]) : Math.max(0, TWEEDE.findIndex((t) => t.id === KLEUREN[basis].id)) }
  const plaatsen = kies([[2], [1, 2], [2, 4], [1, 3], [0, 2], [1]])
  return {
    vorm: Math.floor(Math.random() * SHAPE_KEYS.length), lengte: 4 + Math.floor(Math.random() * 8), huid: vorig.huid,
    nagels: vorig.nagels.map((_, i) => ({ ...(plaatsen.includes(i) ? accent : rust) })),
  }
}

/** Vanaf deze lengte is het geen eigen nagel meer maar een verlenging. */
export const VERLENGD = 4
export const lengteWoord = (o: Ontwerp, t: Teksten) => t.vormen.lengtes[o.lengte < 3 ? 0 : o.lengte < 6 ? 1 : o.lengte < 10 ? 2 : 3]

const UITGEBREID: Art[] = ['trapgevel', 'marmer', 'chroomlijn', 'druppels', 'azalea', 'schildpad', 'torens']
/** Vertaalt het ontwerp naar de regels van de prijslijst, voor een richtprijs. */
export function opDeLijst(o: Ontwerp): Keuze {
  const arts = o.nagels.map((n) => ARTS[n.art])
  const isFrench = (a: Art) => a === 'french' || a === 'microfrench'
  const kleur = o.nagels.some((n) => !KLEUREN[n.kleur].nude)
  const french = arts.some(isFrench)
  const uit: RegelId[] = [`${o.lengte >= VERLENGD ? 'gel' : 'biab'}-${kleur ? 'color' : french ? 'french' : 'nude'}`]
  if (kleur && french) uit.push('x-french')
  if (arts.includes('ombre')) uit.push('x-babyboom')
  if (o.nagels.some((n) => FINISHES[n.afwerking] === 'chroom')) uit.push('x-chrome')
  if (arts.some((a) => UITGEBREID.includes(a))) uit.push('x-uitgebreid')
  else if (arts.some((a) => a !== 'effen' && a !== 'ombre' && !isFrench(a))) uit.push('x-simpel')
  return opgekuist(uit)
}

export const tweedeNaam = (i: number, t: Teksten) => t.atelier.extra[TWEEDE[i].id] ?? t.kleuren[TWEEDE[i].id][0]
/** Arts die een tweede kleur gebruiken; bij de andere heeft de keuze geen zin. */
export const metTweede = (art: number) => ARTS[art] !== 'effen' && ARTS[art] !== 'druppels'

export function lakInWoorden(n: Lak, t: Teksten) {
  const delen = [t.kleuren[KLEUREN[n.kleur].id][0]]
  if (FINISHES[n.afwerking] !== 'glans') delen.push(t.afwerkingen[FINISHES[n.afwerking]].toLowerCase())
  if (n.art) delen.push(`${t.atelier.met} ${t.arts[ARTS[n.art]].toLowerCase()}${metTweede(n.art) ? ` ${t.atelier.in} ${tweedeNaam(n.tweede, t)}` : ''}`)
  return delen.join(' ')
}
const vormInWoorden = (o: Ontwerp, t: Teksten) => `${t.vormen.namen[SHAPE_KEYS[o.vorm]]}, ${lengteWoord(o, t)}.`
/** Korte versie voor het paneel, past altijd op twee regels: "Amandel, lang. Cuberdon, 1 accentnagel" */
export function beschrijfKort(o: Ontwerp, t: Teksten) {
  const hoofd = hoofdlak(o)
  const anders = o.nagels.filter((n) => !gelijk(n, hoofd)).length
  return `${vormInWoorden(o, t)} ${lakInWoorden(hoofd, t)}${anders ? `, ${t.atelier.accent[anders > 1 ? 1 : 0].replace('{n}', String(anders))}` : ''}`
}
/** "Amandel, lang. Cuberdon, behalve ringvinger: Kouter met bloemen in Azalea" */
export function beschrijf(o: Ontwerp, t: Teksten) {
  const hoofd = hoofdlak(o)
  const groepen = new Map<string, number[]>()
  o.nagels.forEach((n, i) => { if (!gelijk(n, hoofd)) { const k = lakInWoorden(n, t); groepen.set(k, [...(groepen.get(k) ?? []), i]) } })
  const rest = [...groepen].map(([wat, wie]) => `${wie.map((i) => t.atelier.vingers[i].toLowerCase()).join(` ${t.kaart.en} `)}${t.dubbelePunt} ${wat}`)
  return `${vormInWoorden(o, t)} ${lakInWoorden(hoofd, t)}${rest.length ? `, ${t.atelier.behalve} ${rest.join(', ')}` : ''}`
}
