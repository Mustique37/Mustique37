/**
 * Beeldenfabriek: rendert alle nagelbeelden van de site met dezelfde shaders als de 3D-scènes.
 * Draait in een browser zonder venster, zie tools/beelden.mjs.
 */
import { ARTS, FINISHES, NailRenderer, SHAPE_KEYS, hexToLinear, type NailPose, type NailSpec, type RGB } from '../src/lib/gl/renderer'
import { KLEUREN } from '../src/config/kleuren'

const c = document.createElement('canvas')
const r = new NailRenderer(c, { preserve: true })
r.distance = 2600
const lak = (id: string) => KLEUREN.find((k) => k.id === id)!

const omgeving = (hex: string, diep: string) => {
  r.sky = hexToLinear(hex).map((v) => v * 0.95 + 0.02) as RGB
  r.floor = hexToLinear(diep).map((v) => v * 0.6) as RGB
}
/** Maakt één beeld en geeft het als PNG terug. */
const beeld = (b: number, h: number, dpr: number, f: () => void) => {
  r.resize(b, h, dpr)
  r.begin('screen')
  f()
  r.gl.finish()
  return c.toDataURL('image/png')
}
const S = (deel: Partial<NailSpec> & { a: string | RGB; b?: string | RGB }): NailSpec => ({
  shape: 'amandel', len: 5.4, finish: 'glans', art: 'effen', seed: 0.3, ...deel,
  a: typeof deel.a === 'string' ? hexToLinear(deel.a) : deel.a,
  b: typeof deel.b === 'string' ? hexToLinear(deel.b) : (deel.b ?? [1, 1, 1]),
})

const uit: Record<string, () => string> = {}

/* Staalkaarten: rechtopstaande nagels naast elkaar, als sprite. */
const rij = (specs: NailSpec[], b = 64, h = 128) => () => {
  omgeving('#F6D9DF', '#D9A5B2')
  return beeld(b * specs.length, h, 2, () =>
    specs.forEach((s, i) => {
      const w = b * 0.375
      r.draw(s, { x: b * (i + 0.5), y: (h - s.len * w) / 2, w, rx: 0.05, tilt: [0.05, 0] })
    }))
}
uit['stalen-lak'] = rij(KLEUREN.map((k) => S({ a: k.hex, finish: 'glans', len: 4.7 })))
uit['stalen-afwerking'] = rij(FINISHES.map((f) => S({ a: '#C4265E', finish: f, len: 4.7 })))
uit['stalen-art'] = rij(ARTS.map((a) => {
  const paar: Partial<Record<(typeof ARTS)[number], [string, string]>> = {
    effen: ['#CF1B1F', '#ffffff'], bladgoud: ['#8E0F1B', '#EFBF4A'], chroomlijn: ['#F3BFCB', '#E8E8EE'], schildpad: ['#C9781E', '#4A1D08'],
    azalea: ['#F6E1DD', '#EE5A93'], druppels: ['#F3BFCB', '#ffffff'], aura: ['#F8DCE2', '#E0316F'], ombre: ['#F6D5D3', '#C2185B'], marmer: ['#F4ECEA', '#7E123E'],
    french: ['#F0C4BF', '#ffffff'], microfrench: ['#F0C4BF', '#CF1B1F'], golven: ['#F4E6E2', '#C81E1E'], steentjes: ['#7E123E', '#ffffff'],
  }
  const [a1, b1] = paar[a] ?? ['#F3BFCB', '#7E123E']
  return S({ a: a1, b: b1, art: a, len: 4.7, shape: a === 'trapgevel' || a === 'french' ? 'squoval' : 'amandel', seed: a === 'aura' ? 0.4 : 0.34 })
}))

/* De kaart: liggende nagels die tonen wat de behandeling doet. */
type Laag = [NailSpec, Partial<NailPose>?]
const liggend = (lagen: Laag[], len = 6.4, b = 300, h = 120, w = 42, dpr = 2.4) => () => {
  omgeving('#E9A9BA', '#7E3450')
  return beeld(b, h, dpr, () => {
    const x = (b - len * w) / 2
    for (const [s, p] of lagen) r.draw(s, { x, y: h / 2, w, rz: -Math.PI / 2, arch: 0.55, tilt: [0, 0.1], ...p })
  })
}
const NATUUR = '#EDB9A9', NUDE = '#E8BBA8', ROZE = '#F0C4BF'
const eigen = (len: number, shape: NailSpec['shape'] = 'ovaal') => S({ a: NATUUR, b: '#FBEFE8', art: 'french', len, shape, seed: 0.3 })
uit['kaart-manicure'] = liggend([[eigen(4.6)]])
uit['kaart-biab'] = liggend([[eigen(5.2, 'squoval')], [S({ a: '#CF1B1F', len: 5.2, shape: 'squoval', seed: 0.42 }), { veeg: 0.62 }]])
uit['kaart-gel'] = liggend([[S({ a: '#F4C7D0', len: 6.7, shape: 'stiletto', finish: 'chroom' })]], 6.7)
uit['kaart-extras'] = liggend([[S({ a: '#F7DDE0', b: '#EE3F83', len: 6, art: 'azalea', seed: 0.21 })]])
uit['kaart-verwijderen'] = liggend([[eigen(5.4, 'ballerina')], [S({ a: '#E0337A', len: 5.4, shape: 'ballerina', finish: 'glitter', seed: 0.9 }), { veeg: 0.36 }]])
/* Vijf teennagels, van groot naar klein, zoals ze naast elkaar zitten. */
type Lak = Partial<NailSpec> & { a: string | RGB; b?: string | RGB }
const tenen = (lak: Lak, b = 300, h = 120, pose: Partial<NailPose> = {}, onder?: Lak) => () => {
  omgeving('#E9A9BA', '#7E3450')
  const k = b / 300
  return beeld(b, h, 2.4, () => {
    let x = 24 * k
    for (const [w, y, hoek] of [[34, 18, 0.05], [21, 36, 0.02], [19.5, 34, -0.03], [17.5, 27, -0.08], [14, 15, -0.14]] as const) {
      x += w * k
      const p = { x, y: (y - 60) * k + h / 2, w: w * k, rz: hoek, arch: 0.5, tilt: [0.1, 0] as [number, number], cuticle: 0.7 }
      if (onder) r.draw(S({ len: 2.35, shape: 'squoval', ...onder }), p)
      r.draw(S({ len: 2.35, shape: 'squoval', seed: w / 40, ...lak }), { ...p, ...pose })
      x += (w + 9) * k
    }
  })
}
uit['kaart-pedicure'] = tenen({ a: '#7E123E' })

/* Eén klein beeld per regel van de prijslijst. */
const vinger = (deel: Partial<NailSpec> & { a: string | RGB; b?: string | RGB }, extra: Laag[] = []) => {
  const s = S({ shape: 'ovaal', len: 4.7, ...deel })
  return liggend([...extra, [s, extra.length ? { veeg: 0.36 } : {}]], s.len, 150, 56, 21, 2.4)
}
uit['regel-manicure'] = vinger({ a: NATUUR, b: '#FBEFE8', art: 'french', len: 3.9 })
uit['regel-biab-nude'] = vinger({ a: NUDE, len: 4.4 })
uit['regel-biab-color'] = vinger({ a: '#CF1B1F', len: 4.4 })
uit['regel-biab-french'] = vinger({ a: ROZE, b: '#ffffff', art: 'french', len: 4.4, shape: 'squoval' })
uit['regel-gel-nude'] = vinger({ a: NUDE, len: 6.3, shape: 'amandel' })
uit['regel-gel-color'] = vinger({ a: '#7E123E', len: 6.3, shape: 'stiletto' })
uit['regel-gel-french'] = vinger({ a: ROZE, b: '#ffffff', art: 'french', len: 6.3, shape: 'ballerina' })
uit['regel-x-french'] = vinger({ a: ROZE, b: '#CF1B1F', art: 'microfrench', len: 5.2, shape: 'amandel' })
uit['regel-x-chrome'] = vinger({ a: '#F3C4CE', finish: 'chroom', len: 5.2, shape: 'amandel' })
uit['regel-x-babyboom'] = vinger({ a: '#F0B9B4', b: '#ffffff', art: 'ombre', len: 5.2, shape: 'amandel' })
uit['regel-x-simpel'] = vinger({ a: ROZE, b: '#7E123E', art: 'stippen', len: 5.2, shape: 'amandel' })
uit['regel-x-uitgebreid'] = vinger({ a: '#F7DDE0', b: '#EE3F83', art: 'azalea', len: 5.2, shape: 'amandel', seed: 0.21 })
/* Bijwerking: de lak schoof mee naar voren, en bij de riem piept de eigen nagel. */
const uitgegroeid = (over: number, deel: Partial<NailSpec> & { a: string | RGB; b?: string | RGB }) => {
  const s = S({ len: 5, ...deel })
  return liggend([[eigen(s.len, s.shape)], [s, { veeg: -(over + 0.18) / s.len }]], s.len, 150, 56, 21, 2.4)
}
uit['regel-bij-eigen'] = uitgegroeid(0.55, { a: '#CF1B1F', shape: 'ovaal' })
uit['regel-bij-ander'] = uitgegroeid(0.95, { a: '#3549C8', shape: 'squoval' })
uit['regel-verwijderen'] = vinger({ a: '#E0337A', finish: 'glitter', len: 5, shape: 'ballerina', seed: 0.9 }, [[eigen(5, 'ballerina')]])
uit['regel-voet-soft'] = tenen({ a: NATUUR }, 150, 64)
uit['regel-voet-color'] = tenen({ a: '#E8354A' }, 150, 64)
uit['regel-voet-naturel'] = tenen({ a: '#F3C9BC', finish: 'jelly' }, 150, 64)
uit['regel-voet-french'] = tenen({ a: ROZE, b: '#ffffff', art: 'french' }, 150, 64)
uit['regel-voet-chrome'] = tenen({ a: '#D9DBE4', finish: 'chroom' }, 150, 64)
uit['regel-voet-af'] = tenen({ a: '#7E123E' }, 150, 64, { veeg: 0.45 }, { a: NATUUR })
/* Een vijl is ook maar een lange nagel met korrel. */
uit['regel-eelt'] = liggend([[S({ a: '#C99B7E', finish: 'glitter', shape: 'ovaal', len: 9.4, seed: 0.4 }), { arch: 0.12 }]], 9.4, 150, 56, 13.5, 2.4)

/* Zes gewoontes op de verzorgingspagina. */
const tip = (lagen: Laag[], len = 5.4) => liggend(lagen, len, 400, 150, Math.min(56, 372 / len), 2)
uit['tip-dag'] = tip([[eigen(5.4)], [S({ a: '#CF1B1F', len: 5.4, shape: 'ovaal', seed: 0.6 }), { veeg: 0.78 }]])
uit['tip-olie'] = tip([[S({ a: '#E8A23C', len: 5.6, finish: 'jelly', seed: 0.44 })]], 5.6)
uit['tip-handschoen'] = tip([[S({ a: '#7E123E', finish: 'mat', len: 5.4, shape: 'squoval' })], [S({ a: '#7E123E', len: 5.4, shape: 'squoval', seed: 0.42 }), { veeg: 0.5 }]])
uit['tip-gereedschap'] = tip([[S({ a: '#D9DBE4', finish: 'chroom', shape: 'stiletto', len: 6.8 })]], 6.8)
uit['tip-peuteren'] = tip([[eigen(5.4, 'ballerina')], [S({ a: '#EE5A93', len: 5.4, shape: 'ballerina', seed: 0.9 }), { veeg: 0.36 }]])
uit['tip-vijl'] = tip([[S({ a: '#C99B7E', finish: 'glitter', shape: 'ovaal', len: 9.4, seed: 0.4 }), { arch: 0.12 }]], 9.4)

/* Losse nagels voor deelbeelden en icoon. */
const los = (s: NailSpec, b = 260, h = 760, p: Partial<NailPose> = {}) => () => {
  omgeving('#6A0F33', '#3A0519')
  const w = Math.min(b * 0.4, (h * 0.94) / s.len)
  return beeld(b, h, 1.5, () => r.draw(s, { x: b / 2, y: h * 0.03, w, ...p }))
}
uit['los-aura'] = los(S({ a: '#F6C9D3', b: '#E0316F', art: 'aura', len: 5.2, seed: 0.4 }), 260, 560)
uit['los-chroom'] = los(S({ a: '#F4C7D0', finish: 'chroom', shape: 'stiletto', len: 7.4, seed: 0.4 }), 260, 790)
uit['los-rood'] = los(S({ a: '#CF1B1F', len: 4.9, seed: 0.7 }), 260, 530)

;(window as unknown as { maak: unknown }).maak = {
  namen: Object.keys(uit),
  een: async (naam: string) => { await r.klaar('nagel'); return uit[naam]() },
  vormen: SHAPE_KEYS,
  kleuren: KLEUREN.map((k) => k.id),
  lak,
}
