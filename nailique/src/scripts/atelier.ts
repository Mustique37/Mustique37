import handUrl from '../assets/hand.webp?url'
import HAND from '../config/hand.json'
import { HUID, LENGTES, alsSpec, type Ontwerp } from '../lib/ontwerp'
import { hexToLinear, type NailSpec, type RGB } from '../lib/gl/renderer'
import { Nagel } from './nagel'
import { Podium, clamp, glad, mix, naar, type PodiumOpties } from './podium'
import { rustig } from './thema'

const RAND = new Float32Array(HAND.flatMap((n) => [n.x, n.y, n.hoek, n.half]))

interface HandOpties {
  opTik?: (vinger: number) => void
  /** Zonder vijver rijst de hand uit de onderrand op. */
  droog?: boolean
  /** Welk deel van de hand onder de rand blijft op een smal doek. */
  diepte?: number
}

/** Een hand die uit een vijver van lak oprijst, met vijf nagels die het ontwerp dragen. */
export class Atelier extends Podium {
  private nagels: Nagel[]
  private tex!: WebGLTexture
  private voorFoto = false
  private tint: RGB
  private opening = 0
  /** -1 = hele hand, anders ingezoomd op één vinger. */
  private welke = -1
  private cam = { s: 1, x: 0, y: 0, mx: 0, my: 0 }
  private lengtes = new Float32Array(5)
  private druppels = new Float32Array(24)
  private raakvlak: { x: number; y: number; hoek: number; w: number; len: number }[] = []
  private hand = { x: 0, y: 0, b: 100, h: 100, water: 0 }
  private lijn = -1

  constructor(canvas: HTMLCanvasElement, private ontwerp: Ontwerp, protected o: PodiumOpties & HandOpties = {}) {
    super(canvas, ['nagel', 'vijver', 'hand'], o)
    this.tint = hexToLinear(HUID[ontwerp.huid])
    this.nagels = ontwerp.nagels.map((n, i) => new Nagel(alsSpec(n, ontwerp, i, this.lengteVan(i, ontwerp.lengte))))
    if (o.still || rustig()) this.opening = 9
    if (o.still) return
    this.volgAanwijzer(o.droog ? canvas.closest('section') ?? canvas : canvas)
    if (!o.opTik) return
    canvas.addEventListener('pointermove', (e) => { if (this.r) canvas.style.cursor = this.raak(e) >= 0 ? 'pointer' : '' }, { passive: true })
    canvas.addEventListener('click', (e) => { if (this.r) this.o.opTik?.(this.raak(e)) })
  }
  /** Lengte in halve nagelbreedtes: nagelbed plus vrije rand. */
  private lengteVan(i: number, stap: number) { return HAND[i].bed / HAND[i].half + 0.35 + (stap / (LENGTES - 1)) * (i === 4 ? 3.5 : 4.5) }

  protected async laden() {
    const beeld = await createImageBitmap(await (await fetch(handUrl)).blob())
    this.tex = this.r.kaart(beeld)
    beeld.close()
  }

  toon(o: Ontwerp, meteen = false) {
    this.ontwerp = o
    this.nagels.forEach((n, i) => {
      const spec = alsSpec(o.nagels[i], o, i, this.lengteVan(i, o.lengte))
      const vlug = meteen || rustig() || !this.r
      if (vlug) n.zet(spec, true)
      else setTimeout(() => { n.zet(spec); this.vraag() }, i * 45)
    })
    if (this.r) this.invoer()
  }
  /** Dezelfde lak op elke vinger, zoals die op de prijslijst staat. */
  toonLak(lak: NailSpec, stap: number) {
    this.nagels.forEach((n, i) => {
      const spec = { ...lak, len: this.lengteVan(i, stap), seed: (lak.seed + i * 0.17) % 1 }
      if (rustig() || !this.r) n.zet(spec, true)
      else setTimeout(() => { n.zet(spec); this.vraag() }, i * 55)
    })
    if (this.r) this.invoer()
  }
  zoom(vinger: number) {
    this.welke = vinger
    if (this.r) this.invoer()
  }

  private raak(e: MouseEvent) {
    const v = this.canvas.getBoundingClientRect()
    const x = e.clientX - v.left, y = v.height - (e.clientY - v.top)
    let beste = -1, dichtst = 1e9
    this.raakvlak.forEach((n, i) => {
      const c = Math.cos(-n.hoek), s = Math.sin(-n.hoek)
      const dx = (x - n.x) * c - (y - n.y) * s, dy = (x - n.x) * s + (y - n.y) * c
      const d = Math.hypot(dx / 1.9, dy - clamp(dy, -n.w * 2, n.len * n.w))
      if (d < n.w * 1.15 && d < dichtst) { beste = i; dichtst = d }
    })
    return beste
  }

  protected get haast() {
    return this.opening < 2.6 || Math.abs(this.cam.s - this.doelCam().s) > 0.004 || this.nagels.some((n) => n.bezig)
  }

  protected indeling() {
    const { width: B, height: H } = this.r
    this.r.distance = Math.max(2200, H * 2.6)
    // tot 62rem staat de navigatie onderaan en mag de hand de volle hoogte gebruiken
    const smal = !this.voorFoto && (B < 620 || matchMedia('(max-width: 62rem)').matches)
    const water = this.o.droog ? 0 : smal ? H * 0.13 : H * 0.165
    // een deel van de pols zit onder de lak, zodat de nagels zo groot mogelijk zijn
    const onder = smal ? this.o.diepte ?? 0.27 : 0.13
    const vrij = smal ? 16 : 104
    const h = Math.min((H - vrij - water) / (1.0 - onder), (B * (smal ? 1.06 : 0.92)) / 0.75)
    const b = h * 0.75
    this.hand = { x: (B - b) / 2 + b * (smal ? 0.02 : 0.03), y: water - onder * h, b, h, water }
    this.cam = this.doelCam()
  }
  private doelCam() {
    const { width: B, height: H } = this.r
    if (this.welke < 0) return { s: 1, x: B / 2, y: H / 2, mx: B / 2, my: H / 2 }
    const n = HAND[this.welke], { x, y, b, h } = this.hand
    const s = B < 620 ? 2.15 : 1.75
    const half = this.nagels[this.welke].spec.len * n.half * h * 0.5
    return { s, x: x + n.x * b - Math.sin(n.hoek) * -half, y: y + (1 - n.y) * h + half * 0.9, mx: B / 2, my: H * 0.52 }
  }

  protected teken(dt: number) {
    const { r, cam, hand: basis } = this
    const stil = this.o.still || rustig()
    this.opening += dt
    const doel = this.doelCam()
    const f = stil ? 1 : naar(dt, 5.2)
    for (const k of ['s', 'x', 'y', 'mx', 'my'] as const) cam[k] += (doel[k] - cam[k]) * f
    const X = (x: number) => (x - cam.x) * cam.s + cam.mx
    const Y = (y: number) => (y - cam.y) * cam.s + cam.my

    const huid = hexToLinear(HUID[this.ontwerp.huid])
    for (let i = 0; i < 3; i++) this.tint[i] += (huid[i] - this.tint[i]) * (stil ? 1 : naar(dt, 7))

    const op = glad(clamp(this.opening / 1.9))
    const zak = (1 - (1 - (1 - op) ** 3)) * basis.h * 0.82
    const deining = stil ? 0 : Math.sin(r.time * 0.7) * 2.2
    const h = basis.h * cam.s, b = basis.b * cam.s
    const links = X(basis.x) + (stil ? 0 : Math.sin(r.time * 0.45) * 2.6 + r.tilt[0] * 5)
    const onder = Y(basis.y - zak) + deining
    const water = Y(basis.water)
    const clipY = this.o.droog ? -1e6 : water - 1
    // de wand achter het doek is CSS; de lijn van de vijver schuift mee als we inzoomen
    if (Math.abs(water - this.lijn) > 0.4) {
      this.lijn = water
      this.canvas.parentElement?.style.setProperty('--lijn', `calc(100% - ${Math.max(0, water).toFixed(1)}px)`)
    }

    const poses = this.nagels.map((n, i) => {
      n.stap(dt)
      const c = HAND[i]
      const w = c.half * h
      this.lengtes[i] = n.len
      this.raakvlak[i] = { x: links + c.x * b, y: onder + (1 - c.y) * h, hoek: -c.hoek, w, len: n.len }
      return {
        x: links + c.x * b, y: onder + (1 - c.y) * h, w,
        rz: -c.hoek, rx: c.kantel * 0.55 - r.tilt[1] * 0.05, ry: (i === 4 ? 0.34 : 0) + r.tilt[0] * 0.1,
        arch: 0.62, clipY, pivot: 0,
      }
    })
    const scene = () => {
      r.drawHand(this.tex, [links, onder, b, h], this.tint, { clipY, nagels: RAND, lengtes: this.lengtes })
      this.nagels.forEach((n, i) => n.teken(r, poses[i]))
    }
    if (water > 2) {
      r.begin('mirror')
      scene()
    }
    r.begin('screen')
    if (water > 2) {
      const { diep, grond, inkt, wand } = this.kl
      if (!stil && this.opening < 2 && this.druppels[3] === 0) this.druppels.set([r.width / 2, water - 8, r.time + 0.15, 0.9, r.width / 2 + 40, water - 14, r.time + 0.9, 0.5])
      r.drawPool({ water, deep: diep, top: mix3(diep, grond, mix(0.38, 1, richting(wand, grond, diep))), glint: inkt, drops: this.druppels, calm: stil ? 0.55 : 1 })
    }
    scene()
  }

  /** Eén beeld op vaste maat, bijvoorbeeld voor een Instagram-story. */
  foto(b: number, h: number) {
    const { r } = this
    const welke = this.welke
    const opening = this.opening
    this.welke = -1
    this.opening = 9
    this.voorFoto = true
    r.resize(b, h, 1)
    this.indeling()
    this.teken(0)
    const uit = document.createElement('canvas')
    uit.width = b
    uit.height = h
    uit.getContext('2d')!.drawImage(this.canvas, 0, 0, b, h)
    this.voorFoto = false
    this.welke = welke
    this.opening = opening
    this.herschik()
    this.teken(0)
    return uit
  }
}
const mix3 = (p: RGB, q: RGB, t: number): RGB => [mix(p[0], q[0], t), mix(p[1], q[1], t), mix(p[2], q[2], t)]
/** Hoe ver de wand van de grond naar de diepe toon is opgeschoven. Dan toont de vijver de lak zelf, zodat de waterlijn blijft opvallen. */
const richting = (wand: RGB, grond: RGB, diep: RGB) => {
  let op = 0, tot = 1e-6
  for (let i = 0; i < 3; i++) { const d = diep[i] - grond[i]; op += (wand[i] - grond[i]) * d; tot += d * d }
  return clamp(op / tot)
}
