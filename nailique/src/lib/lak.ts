import { KLEUREN } from '../config/kleuren'
import { hexToLinear, type NailSpec } from './gl/renderer'

const RUSTIG = ['draak', 'waterzooi', 'boekentoren', 'stropken', 'stoverij', 'overpoort']

/** Een willekeurige lak uit de Gentse kleurkaart, met een tekening die erbij past. Rustig: enkel beige, bruin, goud en zwart. */
export function willekeurigeLak(rustig = false): NailSpec {
  const kies = <X>(a: readonly X[]) => a[Math.floor(Math.random() * a.length)]
  const k = kies(rustig ? KLEUREN.filter((x) => RUSTIG.includes(x.id)) : KLEUREN)
  const finish = kies(['glans', 'glans', 'glans', 'jelly', 'chroom', 'kattenoog', 'glitter', 'parelmoer', 'mat'] as const)
  const vol = finish === 'chroom' || finish === 'kattenoog' || finish === 'glitter'
  const art = vol
    ? kies(['effen', 'effen', 'steentjes'] as const)
    : kies(['effen', 'aura', 'golven', 'marmer', 'chroomlijn', 'druppels', 'bladgoud', 'azalea', 'steentjes', 'trapgevel', 'torens', 'stippen', 'french', 'schildpad', 'ombre'] as const)
  const tweede = art === 'chroomlijn' ? '#E8E8EE' : art === 'bladgoud' ? '#EFBF4A' : k.art
  return { shape: 'amandel', len: 5, a: hexToLinear(k.hex), b: hexToLinear(tweede), finish, art, seed: Math.random() }
}
