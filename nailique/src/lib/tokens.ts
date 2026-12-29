import { KLEUREN, NACHT, STANDAARD, STUDIOKLEUREN, type Studio, type Tint } from '../config/kleuren'
import { eersteOp, gedempt } from './contrast'

/** De rollen die met de lak meekleuren, met leesbare tekst erop. */
export function lakrollen(t: Tint, s: Studio = STUDIOKLEUREN) {
  const opDiep = eersteOp(t.diep, 7, s.licht, s.inkt)
  return {
    accent: t.accent,
    'op-accent': eersteOp(t.accent, 4.6, s.licht, s.inkt, '#ffffff', s.grond),
    diep: t.diep,
    'op-diep': opDiep,
    'zacht-diep': gedempt(opDiep, t.diep),
    gloed: t.gloed,
    'op-gloed': eersteOp(t.gloed, 5.5, t.diep, s.inkt, s.grond),
  }
}
/** Alle kleurrollen: de vaste kleuren van de studio en die van de lak. */
export const rollen = (t: Tint, s: Studio = STUDIOKLEUREN) => ({ grond: s.grond, licht: s.licht, inkt: s.inkt, zacht: s.zacht, ...lakrollen(t, s) })

const regel = (r: Record<string, string>) => Object.entries(r).map(([k, v]) => `--${k}:${v}`).join(';')

/** Eén regel per lak; <html data-kleur="..."> kiest. De lamp wint altijd. */
export const paletCss = [
  `:root{${regel(rollen(STANDAARD.site))}}`,
  ...KLEUREN.filter((k) => k !== STANDAARD).map((k) => `:root[data-kleur="${k.id}"]{${regel(lakrollen(k.site))}}`),
  `:root[data-lamp="aan"]{${regel(rollen(NACHT, NACHT))};color-scheme:dark}`,
].join('')
