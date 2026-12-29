import { kleurVan } from '../config/kleuren'
import { REGELS, basisVan, isBijwerking, type Keuze } from '../lib/keuze'
import { hexToLinear, type NailSpec } from '../lib/gl/renderer'
import { Nagel } from './nagel'
import { Podium, clamp, mix, naar } from './podium'
import { kleurId, opPalet, rustig } from './thema'

const NATUUR = hexToLinear('#EDB9A9'), NUDE = hexToLinear('#E8BBA8'), ROZE = hexToLinear('#F0C0BB'), WIT = hexToLinear('#FFFFFF')

/** Wat je op de prijslijst aantikt, als lak op een nagel. */
export function lakVan(keuze: Keuze, waar: 'handen' | 'voeten'): NailSpec {
  const basis = basisVan(keuze, waar) ?? ''
  const kleur = kleurVan(kleurId())
  const lak = hexToLinear(kleur.hex)
  const teen = waar === 'voeten'
  const lang = basis.startsWith('gel-')
  const s: NailSpec = { shape: teen ? 'squoval' : lang ? 'amandel' : 'ovaal', len: teen ? 2.35 : lang ? 7.6 : basis === 'manicure' || !basis ? 4.1 : 4.9, a: NATUUR, b: hexToLinear('#FBEFE8'), finish: 'glans', art: teen ? 'effen' : 'french', seed: 0.3 }
  if (!basis || basis === 'manicure' || basis === 'voet-soft') return s
  s.art = 'effen'
  if (basis.endsWith('-color')) { s.a = lak; s.b = hexToLinear(kleur.art) }
  else if (basis.endsWith('-french')) { s.a = ROZE; s.b = WIT; s.art = 'french'; if (!teen) s.shape = lang ? 'ballerina' : 'squoval' }
  else { s.a = NUDE; s.b = WIT }
  if (basis === 'voet-chrome') { s.a = hexToLinear('#DADCE5'); s.finish = 'chroom' }
  if (keuze.includes('x-french')) { s.art = 'microfrench'; s.b = basis.endsWith('-color') ? WIT : lak }
  if (keuze.includes('x-babyboom')) { s.a = ROZE; s.b = WIT; s.art = 'ombre' }
  if (keuze.includes('x-chrome')) { s.finish = 'chroom'; if (!basis.endsWith('-color')) s.a = hexToLinear('#F3C4CE') }
  if (keuze.includes('x-simpel')) { s.art = 'stippen'; s.b = basis.endsWith('-color') ? hexToLinear(kleur.art) : lak }
  if (keuze.includes('x-uitgebreid')) { s.art = 'azalea'; s.b = basis.endsWith('-color') ? hexToLinear(kleur.art) : hexToLinear('#EE3F83'); s.seed = 0.21 }
  return s
}

const TENEN = [[34, 14, 0.05], [21, 32, 0.02], [19.5, 30, -0.03], [17.5, 22, -0.08], [14, 9, -0.14]] as const

/** De levende staal naast de prijslijst: één grote nagel, of vijf teennagels. */
export class Proef extends Podium {
  private nagels: Nagel[]
  private weg = 0
  private af = false
  /** Uitgroei bij de riem in halve nagelbreedtes. Een bijwerking vult die op. */
  private gat = 0

  /** klein: één nagel die uit de balk met het totaal steekt; hij volgt handen, of anders voeten. */
  constructor(canvas: HTMLCanvasElement, private waar: 'handen' | 'voeten', private keuze: Keuze, private klein = false) {
    super(canvas, ['nagel'])
    this.nagels = Array.from({ length: waar === 'handen' ? 1 : 5 }, () => new Nagel(lakVan(keuze, waar)))
  }
  protected async voorbereiden() {
    if (!this.klein) this.volgAanwijzer(this.canvas.closest('section') ?? this.canvas)
    opPalet(() => this.toon(this.keuze))
  }
  toon(keuze: Keuze) {
    if (this.r && !rustig() && keuze.some(isBijwerking) && !this.keuze.some(isBijwerking)) this.gat = 0.85
    this.keuze = keuze
    if (this.klein) this.waar = keuze.some((id) => REGELS[id].groep.waar === 'handen') ? 'handen' : 'voeten'
    const lak = lakVan(keuze, this.waar)
    // enkel verwijderen gekozen: dan toont de nagel hoe de oude lak eraf gaat
    this.af = keuze.includes(this.waar === 'handen' ? 'verwijderen' : 'voet-af') && !basisVan(keuze, this.waar)
    this.nagels.forEach((n, i) => {
      const spec = { ...lak, seed: (lak.seed + i * 0.17) % 1 }
      if (this.r && !rustig()) setTimeout(() => { n.zet(spec); this.vraag() }, i * 70)
      else n.zet(spec, true)
    })
    if (this.r) this.invoer()
  }
  protected get haast() { return this.gat > 0 || this.nagels.some((n) => n.bezig) || Math.abs(this.weg - Number(this.af)) > 0.01 }
  protected indeling() { this.r.distance = 2400 }

  protected teken(dt: number) {
    const { r } = this
    const B = r.width, H = r.height
    this.weg += (Number(this.af) - this.weg) * naar(dt, 4)
    this.gat = Math.max(0, this.gat - dt * 0.6)
    r.begin('screen')
    const oud: NailSpec = { ...this.nagels[0].spec, a: hexToLinear(kleurVan(kleurId()).hex), finish: 'glitter', art: 'effen', seed: 0.9 }
    const adem = rustig() ? 0 : Math.sin(r.time * 0.6) * 0.03
    if (this.waar === 'handen' || this.klein) {
      const n = this.nagels[0]
      n.stap(dt)
      // onder de titel en boven de balk met het totaal blijven, ook met een lange nagel
      const w = this.klein ? Math.min(B * 0.33, (H * 0.94) / n.len) : Math.min(B * 0.2, H * 0.098, 118, (H * 0.58) / n.len)
      const pose = { x: B * 0.5, y: H * (this.klein ? 0.49 : 0.415), w, pivot: 0.5, rx: 0.12 - r.tilt[1] * 0.12, ry: -0.3 + r.tilt[0] * 0.3 + adem, rz: this.klein ? -0.06 : -0.36 + r.tilt[0] * 0.05, arch: 0.62 }
      const gat = Math.min(0.55, this.gat)
      if (gat > 0.03) r.draw({ ...n.spec, len: n.len, a: NATUUR, finish: 'glans', art: 'effen' }, pose)
      n.teken(r, gat > 0.03 ? { ...pose, veeg: -(gat + 0.18) / n.len } : pose)
      if (this.weg > 0.02) r.draw({ ...oud, len: n.len }, { ...pose, veeg: mix(0, 0.46, this.weg) })
    } else {
      const k = Math.min(B / 300, H / 190)
      let x = B / 2 - 124 * k
      TENEN.forEach(([w, y, hoek], i) => {
        const n = this.nagels[i]
        n.stap(dt)
        x += w * k
        const pose = { x, y: H * 0.5 + (y - 45) * k + adem * 60 * clamp(1 - i * 0.15), w: w * k, rz: hoek, rx: 0.16 - r.tilt[1] * 0.12, ry: r.tilt[0] * 0.24 + (i - 1) * 0.04, arch: 0.55, cuticle: 0.7 }
        n.teken(r, pose)
        if (this.weg > 0.02) r.draw({ ...oud, len: n.len, shape: 'squoval' }, { ...pose, veeg: mix(0, 0.46, this.weg) })
        x += (w + 9) * k
      })
    }
  }
}
