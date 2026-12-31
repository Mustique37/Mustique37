import { STANDAARD, kleurVan, type Kleur } from '../config/kleuren'
import { NA, QUE, X_HOOGTE } from '../config/woordmerk'
import { hexToLinear, type Art, type Finish, type RGB, type Shape } from '../lib/gl/renderer'
import { valtOp, willekeurigeLak } from '../lib/lak'
import { Nagel } from './nagel'
import { Podium, clamp, glad, mix, naar, veer, type PodiumOpties } from './podium'
import { kleurId, opPalet, rustig, zetKleur } from './thema'

interface Toren {
  nagel: Nagel
  /** De lak van de kleurkaart die de hele site krijgt als je deze toren aantikt, en de kleur die je ziet. */
  lak: Kleur
  hex: string
  /** Hoogte in de skyline, 0..1. */
  hoogte: number
  /** Plaats in het woordmerk (i, l, i) of -1. */
  letter: number
  rijs: number
  duw: number
  duwV: number
  flits: number
  leun: number
}

/** De skyline: tien torens, de drie van Gent in het midden. Per toren de lak die erbij hoort, de hoogte, de letter en het ontwerp. */
const START: [string, number, number, Shape, string, string, Finish, Art, number][] = [
  ['kouter', 0.46, -1, 'ovaal', '#F6E1DD', '#EE5A93', 'glans', 'azalea', 0.21],
  ['mosterd', 0.63, -1, 'ballerina', '#DDA01F', '#5A2A05', 'glans', 'druppels', 0.44],
  ['leie', 0.56, -1, 'amandel', '#0F4F55', '#CFEFEA', 'kattenoog', 'effen', 0.52],
  ['waterzooi', 0.7, -1, 'vierkant', '#F0C4BF', '#7E123E', 'glans', 'trapgevel', 0.3],
  ['azalea', 0.82, 0, 'amandel', '#F6C9D3', '#E0316F', 'glans', 'aura', 0.4],
  ['drietorens', 1, 1, 'stiletto', '#F4C7D0', '#FFFFFF', 'chroom', 'effen', 0.4],
  ['dullegriet', 0.77, 2, 'amandel', '#CF1B1F', '#FFD9D2', 'glans', 'effen', 0.7],
  ['boekentoren', 0.6, -1, 'ballerina', '#F4E6E2', '#C81E1E', 'glans', 'golven', 0.12],
  ['lamgods', 0.72, -1, 'stiletto', '#8E0F1B', '#EFBF4A', 'glans', 'bladgoud', 0.61],
  ['drietorens', 0.5, -1, 'ovaal', '#5C0D2C', '#F3BFCB', 'glans', 'torens', 0.3],
]
const HOOGSTE = 5

export interface HeroMaten {
  /** Midden en halve breedte van de middelste toren, in css px. */
  toren: number
  half: number
  /** Afstand van de onderkant tot het lakoppervlak. */
  water: number
  /** Linker- en rechterrand van het woordmerk. */
  links: number
  rechts: number
  korps: number
}

export interface HeroOpties extends PodiumOpties {
  /** Onderkant van de kop in css px van boven; de torens blijven daaronder op smalle schermen. */
  vrij?: () => number
  opMaat?: (m: HeroMaten) => void
}

type Beeld = { tex: WebGLTexture; x: number; b: number; h: number; onder: number }

export class Hero extends Podium {
  torens: Toren[]
  /** Scrollvoortgang 0..1, van woordmerk naar skyline. */
  voortgang = 0
  private getoond = 0
  private opening = 0
  private druppels = new Float32Array(24)
  private druppelNr = 0
  private letters: Beeld[] = []
  private vlakken: { x: number; w: number; top: number }[] = []
  private maten = { nb: 80, plaatsen: [0, 0, 0], korps: 200, hoogtes: [200, 300, 180] }
  private spoor = { x: -1e4, y: -1e4 }
  private volgende = 5.5
  private aangeraakt = false
  /** De sitekleur waar de skyline op afgestemd is. */
  private site = STANDAARD

  constructor(canvas: HTMLCanvasElement, protected o: HeroOpties = {}) {
    super(canvas, ['nagel', 'vijver', 'letter'], o)
    this.torens = START.map(([lak, hoogte, letter, shape, a, b, finish, art, seed]) => ({
      nagel: new Nagel({ shape, len: 5, a: hexToLinear(a), b: hexToLinear(b), finish, art, seed }),
      lak: kleurVan(lak), hex: a, hoogte, letter, rijs: 0, duw: 0, duwV: 0, flits: 0, leun: 0,
    }))
    if (o.still || rustig()) this.opening = 9
    if (o.still) return
    this.luister()
    this.kleurMee()
    opPalet(() => this.kleurMee())
  }

  private luister() {
    this.volgAanwijzer(this.canvas)
    this.canvas.addEventListener('pointermove', () => {
      if (!this.r) return
      const { px, py } = this.kantel
      const v = Math.hypot(px - this.spoor.x, py - this.spoor.y)
      if (v < 26) return
      if (py < this.water && this.spoor.x > -1000) this.druppel(px, py, clamp(v / 90, 0.15, 0.7))
      this.spoor = { x: px, y: py }
      this.canvas.style.cursor = this.raak(px, py) >= 0 ? 'pointer' : ''
    }, { passive: true })
    this.canvas.addEventListener('click', (e) => {
      if (!this.r) return
      const v = this.canvas.getBoundingClientRect()
      const x = e.clientX - v.left, y = v.height - (e.clientY - v.top)
      const i = this.raak(x, y)
      if (i >= 0) this.tik(i)
      else if (y < this.water) this.druppel(x, y, 1)
      this.invoer()
    })
  }

  get water() {
    const { width: B, height: H } = this.r
    // op gsm moeten tekst en knoppen boven de menubalk in de vijver passen
    return Math.round(B < 700 ? Math.max(H * 0.29, 236) : Math.max(H * 0.245, 150))
  }

  protected async laden() { this.letters = [] }
  protected indeling() {
    const { width: B, height: H, gl } = this.r
    const smal = B < 700
    this.r.distance = Math.max(2400, B * 2.2)
    // korps zo groot dat woordmerk en nagels samen de breedte vullen
    const nagelRatio = smal ? 0.37 : 0.345
    const gat = 0.058
    const breedte = (d: typeof NA | typeof QUE) => (d.kader[2] - d.kader[0]) / 1000
    const eenheid = breedte(NA) + breedte(QUE) + 3 * nagelRatio + 4 * gat
    const korps = Math.min((B - (smal ? 32 : Math.max(96, B * 0.09))) / eenheid, H * (smal ? 0.42 : 0.52))
    const nb = korps * nagelRatio, g = korps * gat
    const tot = eenheid * korps
    const x0 = (B - tot) / 2
    const n0 = x0 + breedte(NA) * korps + g
    this.letters.forEach((l) => gl.deleteTexture(l.tex))
    this.letters = [this.beeldVan(NA, korps, x0), this.beeldVan(QUE, korps, n0 + 3 * nb + 3 * g)]

    // de middelste toren prikt op breed scherm door de kop, op smal scherm staat hij eronder
    const ruimte = H - this.water
    const top = smal ? ruimte - (this.o.vrij?.() ?? H * 0.3) - 14 : Math.min(korps * 1.62, ruimte - 92)
    const hoogtes = smal ? [0.74, 1, 0.66].map((v) => v * top) : [0.575, 1, 0.53].map((v) => v * top)
    this.maten = { nb, korps, hoogtes, plaatsen: [0, 1, 2].map((i) => n0 + nb / 2 + i * (nb + g)) }
    this.o.opMaat?.({ toren: this.maten.plaatsen[1], half: nb / 2, water: this.water, links: x0, rechts: x0 + tot, korps })
  }

  private beeldVan(deel: typeof NA | typeof QUE, korps: number, x: number): Beeld {
    const [l, t, r, b] = deel.kader
    const s = korps / 1000, d = Math.min(devicePixelRatio || 1, 2), rand = 2
    const breed = (r - l) * s + rand * 2, hoog = (b - t) * s + rand * 2
    const c = document.createElement('canvas')
    c.width = Math.ceil(breed * d)
    c.height = Math.ceil(hoog * d)
    const k = c.getContext('2d')!
    k.scale(d, d)
    k.translate(rand - l * s, rand - t * s)
    k.scale(s, s)
    k.fillStyle = '#fff'
    k.fill(new Path2D(deel.pad))
    return { tex: this.r.texture(c), x: x - rand, b: breed, h: hoog, onder: b * s + rand }
  }

  druppel(x: number, y: number, kracht: number) {
    if (rustig()) return
    this.druppels.set([x, y, this.r.time, kracht], this.druppelNr * 4)
    this.druppelNr = (this.druppelNr + 1) % 6
  }

  /** De toren onder of vlak naast dit punt (y van onderen), of -1. Een vinger mikt niet op de pixel. */
  raak(x: number, y: number) {
    const speling = 12
    let beste = -1, naast = speling
    this.vlakken.forEach((v, i) => {
      // wat nog onder water staat, kun je niet aantikken
      if (!v || v.top <= this.water + 2 || y <= this.water || y >= v.top + speling) return
      const d = Math.abs(x - v.x) - v.w
      if (d < naast) { naast = d; beste = i }
    })
    return beste
  }

  /** Draagt de site een andere lak, dan krijgt elke toren die daarin zou wegvallen een nieuwe. */
  private kleurMee() {
    const site = kleurVan(kleurId())
    if (site === this.site) return
    this.site = site
    for (const t of this.torens) if (!valtOp(t.lak, t.hex, site)) this.verf(t)
  }
  private verf(t: Toren) {
    const { lak, spec } = willekeurigeLak(this.site)
    t.lak = lak
    t.hex = lak.hex
    t.nagel.zet({ ...spec, shape: t.nagel.spec.shape, len: 5 }, rustig() || !this.r)
  }
  private herlak(i: number, kracht: number) {
    const t = this.torens[i]
    t.duwV = -3.2
    t.flits = 1
    this.verf(t)
    const v = this.vlakken[i]
    if (v) this.druppel(v.x, this.water - 6, kracht)
    this.invoer()
  }

  /** De hele site neemt de kleur van de aangetikte toren over; de toren zelf krijgt een nieuwe lak. */
  tik(i: number) {
    this.aangeraakt = true
    zetKleur(this.torens[i].lak.id)
    this.herlak(i, 1)
  }
  /** Tien nieuwe torens, en de site in de kleur die de hoogste had. */
  alles() {
    this.aangeraakt = true
    this.site = this.torens[HOOGSTE].lak
    zetKleur(this.site.id)
    this.torens.forEach((_, i) => (rustig() ? this.herlak(i, 1) : setTimeout(() => this.herlak(i, 1), i * 70)))
  }

  protected get haast() { return this.opening < 2.5 || Math.abs(this.voortgang - this.getoond) > 0.002 }

  protected teken(dt: number) {
    const { r } = this
    const B = r.width, wy = this.water, smal = B < 700
    const stil = this.o.still || rustig()
    this.opening += dt
    this.getoond += (this.voortgang - this.getoond) * (stil ? 1 : naar(dt, 9))
    const p = this.getoond
    const k = glad(clamp(p / 0.62))
    const marge = smal ? 12 : Math.max(48, B * 0.055)
    const stap = (B - marge * 2) / 10
    const nb10 = stap * (smal ? 0.86 : 0.76)
    const maxH = smal ? Math.min((r.height - wy) * 0.56, B * 1.15) : r.height * 0.455

    // in rust krijgt af en toe een toren vanzelf een nieuwe lak
    if (!stil && p > 0.9 && !this.aangeraakt && (this.volgende -= dt) < 0) {
      this.volgende = 2.8
      this.herlak(Math.floor(Math.random() * 10), 0.6)
    }

    const houdingen = this.torens.map((t, i) => {
      const x10 = marge + stap * (i + 0.5)
      const h10 = maxH * t.hoogte
      let x = x10, w = nb10 / 2, h = h10, op = 1
      if (t.letter >= 0) {
        x = mix(this.maten.plaatsen[t.letter], x10, k)
        w = mix(this.maten.nb / 2, nb10 / 2, k)
        h = mix(this.maten.hoogtes[t.letter], h10, k)
        const d = clamp((this.opening - 0.25 - t.letter * 0.14) / 1.15)
        op = d <= 0 ? 0 : veer(d)
      } else {
        const d = clamp((p - 0.2 - (Math.abs(i - 5) - 1) * 0.055) / 0.34)
        op = d <= 0 ? 0 : veer(d)
      }
      t.nagel.stap(dt)
      if (stil) t.duw = t.duwV = t.flits = 0
      else {
        t.duwV += (-t.duw * 190 - t.duwV * 13) * dt
        t.duw += t.duwV * dt
        t.flits *= Math.exp(-dt * 3)
      }
      if (t.rijs < 0.12 && op >= 0.12) this.druppel(x, wy - 4, 0.9)
      t.rijs = op
      const nabij = stil ? 0 : Math.exp(-(((this.kantel.px - x) / (B * 0.13)) ** 2)) * 0.06
      t.leun += (nabij - t.leun) * naar(dt, 6)
      h *= 1 + t.leun
      const zicht = h * op + t.duw * h * 0.16
      this.vlakken[i] = { x, w, top: wy + zicht }
      return { x, w, h, zicht }
    })

    const zink = glad(clamp(p / 0.34))
    const stijg = 1 - veer(clamp((this.opening - 0.05) / 0.9))
    const xh = (X_HOOGTE / 1000) * this.maten.korps
    const scene = (spiegel: boolean) => {
      houdingen.forEach((q, i) => {
        if (q.zicht <= 2) return
        const t = this.torens[i]
        t.nagel.teken(r, {
          x: q.x, y: wy - (q.h - q.zicht), w: q.w, cuticle: 0, clipY: wy - 0.5, arch: 0.5,
          ry: r.tilt[0] * 0.05 + (q.x / B - 0.5) * 0.12, rx: -r.tilt[1] * 0.02,
          tilt: [r.tilt[0] + (i - 4.5) * 0.05 + t.flits * 0.9, r.tilt[1] + t.flits * 0.4],
        }, Math.max(q.h / q.w, 2.2))
      })
      const y = -(zink * 1.7 + stijg * 1.25) * xh
      // de staart van de q hangt over de rand van de lak, tot de letters wegzakken
      const staart = spiegel ? 0 : clamp(1 - (zink + Math.max(stijg, 0)) * 5)
      if (y > -xh * 1.5) for (const l of this.letters) r.drawSprite(l.tex, [l.x, wy - l.onder + y, l.b, l.h], this.kl.inkt, 1, wy - 0.5, staart)
    }

    r.begin('mirror')
    scene(true)
    r.begin('screen')
    const { grond: g, diep: d } = this.kl
    const boven = [0, 1, 2].map((c) => mix(g[c], d[c], 0.14)) as RGB
    r.drawPool({ water: wy, deep: d, top: boven, glint: this.kl.inkt, drops: this.druppels, calm: stil ? 0.8 : 1 })
    scene(false)
  }
}
