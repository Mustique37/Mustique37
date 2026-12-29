/** WCAG-contrast, gebruikt tijdens het bouwen om leesbare combinaties te kiezen. */
const kanalen = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export const helderheid = (hex: string) => {
  const [r, g, b] = kanalen(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: string, b: string) => {
  const [x, y] = [helderheid(a), helderheid(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
export const meng = (a: string, b: string, t: number) => {
  const [p, q] = [kanalen(a), kanalen(b)]
  return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('')
}
/** De best leesbare van de aangeboden kleuren op deze achtergrond. */
export const besteOp = (achter: string, ...keuzes: string[]) => keuzes.reduce((a, b) => (contrast(achter, b) > contrast(achter, a) ? b : a))
/** De eerste kleur die ruim leesbaar is; anders de best leesbare. Zo blijft tekst in het palet. */
export const eersteOp = (achter: string, minimum: number, ...keuzes: string[]) => keuzes.find((k) => contrast(achter, k) >= minimum) ?? besteOp(achter, ...keuzes)
/** Mengt voor naar achter toe zolang de tekst leesbaar blijft. */
export function gedempt(voor: string, achter: string, minimum = 4.9) {
  for (let t = 0.34; t > 0; t -= 0.03) {
    const k = meng(voor, achter, t)
    if (contrast(k, achter) >= minimum) return k
  }
  return voor
}
