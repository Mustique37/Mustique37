import { KLEUREN, type Kleur } from '../config/kleuren'
import { afstand } from './contrast'
import { hexToLinear, type NailSpec } from './gl/renderer'

/** Valt een nagel in deze kleur op tegen de achtergrond van de site, en geeft hij de site bij een tik een echt andere kleur? */
export const valtOp = (lak: Kleur, hex: string, site: Kleur) =>
  lak !== site && afstand(hex, site.site.grond) >= 0.16 && afstand(lak.site.grond, site.site.grond) >= 0.1

/** Een willekeurige lak uit de Gentse kleurkaart die opvalt op de site zoals ze nu is, met een tekening die erbij past. */
export function willekeurigeLak(site: Kleur): { lak: Kleur; spec: NailSpec } {
  const kies = <X>(a: readonly X[]) => a[Math.floor(Math.random() * a.length)]
  const lak = kies(KLEUREN.filter((k) => valtOp(k, k.hex, site)))
  const finish = kies(['glans', 'glans', 'glans', 'jelly', 'chroom', 'kattenoog', 'glitter', 'parelmoer', 'mat'] as const)
  const vol = finish === 'chroom' || finish === 'kattenoog' || finish === 'glitter'
  const art = vol
    ? kies(['effen', 'effen', 'steentjes'] as const)
    : kies(['effen', 'aura', 'golven', 'marmer', 'chroomlijn', 'druppels', 'bladgoud', 'azalea', 'steentjes', 'trapgevel', 'torens', 'stippen', 'french', 'schildpad', 'ombre'] as const)
  const tweede = art === 'chroomlijn' ? '#E8E8EE' : art === 'bladgoud' ? '#EFBF4A' : lak.art
  return { lak, spec: { shape: 'amandel', len: 5, a: hexToLinear(lak.hex), b: hexToLinear(tweede), finish, art, seed: Math.random() } }
}
