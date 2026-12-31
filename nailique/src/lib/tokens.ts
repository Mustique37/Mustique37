import { KLEUREN, NACHT, type Kleur } from '../config/kleuren'
import { afstand, contrast, eersteOp, gedempt } from './contrast'

/** Alle rollen van één palet, inclusief de afgeleide. */
export function rollen(s: Kleur['site']) {
  const opDiep = eersteOp(s.diep, 7, s.inkt, s.grond, '#ffffff', '#1a0610')
  const opAccent = eersteOp(s.accent, 5.5, s.diep, s.inkt, s.grond, '#ffffff', '#22040f')
  // bij een paar lakken lijkt het accent te sterk op de inkt om erop te staan; dan neemt de diepe toon het over
  const zichtbaar = afstand(s.accent, s.inkt) >= 0.13
  return {
    grond: s.grond,
    inkt: s.inkt,
    zacht: contrast(s.zacht, s.grond) >= 4.6 ? s.zacht : gedempt(s.inkt, s.grond, 4.6),
    diep: s.diep,
    accent: s.accent,
    wand: s.wand,
    'op-accent': opAccent,
    'accent-inkt': zichtbaar ? s.accent : s.diep,
    'op-accent-inkt': zichtbaar ? opAccent : opDiep,
    // de menubalk zweeft over de hele site: een knop in de diepe toon krijgt dan een rand, zodat hij niet opgaat in de vijver
    'rand-inkt': zichtbaar ? s.accent : s.inkt,
    'op-diep': opDiep,
    'zacht-diep': gedempt(opDiep, s.diep),
    'zacht-inkt': gedempt(s.grond, s.inkt),
    // waar tekst in de vijver staat, ligt er lak over de weerspiegeling: meer als de tekst weinig speling heeft
    sluier: contrast(opDiep, s.diep) < 6 ? '86%' : '70%',
  }
}
const regel = (s: Kleur['site']) => Object.entries(rollen(s)).map(([k, v]) => `--${k}:${v}`).join(';')

/** Eén regel per lak; <html data-kleur="..."> kiest. De lamp wint altijd. */
export const paletCss = [
  `:root{${regel(KLEUREN[0].site)}}`,
  ...KLEUREN.slice(1).map((k) => `:root[data-kleur="${k.id}"]{${regel(k.site)}}`),
  `:root[data-lamp="aan"]{${regel(NACHT)};color-scheme:dark}`,
].join('')
