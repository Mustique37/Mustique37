import { SHAPES, type Shape } from './gl/renderer'

const klem = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

/** Halve breedte van de nagel op hoogte y. Dezelfde formule als in de vertexshader. */
export function profiel(y: number, len: number, s: readonly number[], riem = 0.9) {
  const d = Math.min(s[0], len * 0.85)
  const taps = 1 - (1 - s[1]) * klem((y - (len - d)) / d) ** s[2]
  const r = Math.min(s[3], len * 0.6)
  const rond = Math.max(1 - klem((y - (len - r)) / r) ** s[4], 0) ** (1 / s[5])
  if (riem <= 0.001) return taps * rond
  const onder = Math.max(1 - klem((riem - y) / riem) ** 2.3, 0) ** (1 / 2.3)
  const t = klem(y / (len * 0.6))
  return taps * rond * onder * (0.94 + 0.06 * t * t * (3 - 2 * t))
}

/** Omtrek als vloeiend SVG-pad. De nagel staat rechtop, tip boven, in een vak van 2 bij len eenheden maal schaal. */
export function omtrek(vorm: Shape | readonly number[], len: number, schaal = 10, riem = 0.9, stappen = 24) {
  const s = typeof vorm === 'string' ? SHAPES[vorm] : vorm
  type Punt = readonly [number, number]
  const links: Punt[] = []
  const rechts: Punt[] = []
  for (let i = 0; i <= stappen; i++) {
    const y = len * (0.5 - 0.5 * Math.cos((Math.PI * i) / stappen))
    const h = profiel(y, len, s, riem)
    rechts.push([(1 + h) * schaal, (len - y) * schaal])
    links.push([(1 - h) * schaal, (len - y) * schaal])
  }
  // de punten zijn stuurpunten: de lijn loopt van midden naar midden, dus zonder knikken
  const punten = [...rechts, ...links.reverse()]
  const f = (x: number, y: number) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`
  const midden = (p: Punt, q: Punt) => f((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
  return `M${midden(punten[punten.length - 1], punten[0])}${punten.map((p, i) => `Q${f(...p)} ${midden(p, punten[(i + 1) % punten.length])}`).join('')}Z`
}
