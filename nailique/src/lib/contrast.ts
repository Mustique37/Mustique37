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
/** Zichtbaar verschil tussen twee kleuren (afstand in OKLab). Onder 0,13 vloeien grote vlakken in elkaar over. */
export const afstand = (a: string, b: string) => {
  const lab = (hex: string) => {
    const [r, g, bl] = kanalen(hex).map((v) => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl)
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
  }
  const [p, q] = [lab(a), lab(b)]
  return Math.hypot(...p.map((v, i) => v - q[i]))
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
