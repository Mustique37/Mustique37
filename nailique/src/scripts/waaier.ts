import { KLEURKAART } from '../config/kleuren'
import { hexToLinear, type NailSpec } from '../lib/gl/renderer'
import { Podium, clamp, type PodiumOpties } from './podium'
import { rustig } from './thema'

const AANTAL = KLEURKAART.length
const STAP = (Math.PI * 2) / AANTAL
const rond = (i: number) => ((i % AANTAL) + AANTAL) % AANTAL
const LENGTES: Record<string, number> = { ovaal: 4.6, squoval: 4.7, vierkant: 5, amandel: 5.5, ballerina: 5.8, stiletto: 6.4 }

export interface WaaierOpties extends PodiumOpties {
  /** De nagel die bovenaan staat is veranderd; vast = het wiel ligt stil. */
  opKeuze?: (index: number, vast: boolean) => void
}

/** De kleurwaaier: alle lakken als een roosvenster rond een as. */
export class Waaier extends Podium {
  private stand: number
  private doel: number
  private vaart = 0
  private greep: { x: number; stand: number; vorigX: number; tijd: number; ver: boolean } | null = null
  /** Alleen draaien met de hand kiest een kleur; knoppen hebben dat zelf al gedaan. */
  private vrij = false
  private gemeld = -1
  private specs: NailSpec[]
  private m = { cx: 0, cy: 0, r0: 300, w: 42, smal: false }

  constructor(canvas: HTMLCanvasElement, start: number, protected o: WaaierOpties = {}) {
    super(canvas, ['nagel'], o)
    this.stand = this.doel = start
    this.specs = KLEURKAART.map((k, i) => ({
      shape: k.vorm, len: LENGTES[k.vorm], a: hexToLinear(k.hex), b: hexToLinear(k.art), finish: k.finish, art: k.ontwerp, seed: (i * 0.377 + 0.21) % 1,
    }))
    if (!o.still) this.luister()
  }

  private luister() {
    const c = this.canvas
    this.volgAanwijzer(c)
    c.addEventListener('pointerdown', (e) => {
      if (!this.r || e.button) return
      this.greep = { x: e.clientX, stand: this.stand, vorigX: e.clientX, tijd: e.timeStamp, ver: false }
      this.vaart = 0
    })
    addEventListener('pointermove', (e) => {
      const g = this.greep
      if (!g) return
      const dx = e.clientX - g.x
      if (!g.ver && Math.abs(dx) > 6) { g.ver = this.vrij = true; c.setPointerCapture?.(e.pointerId) }
      if (!g.ver) return
      const per = (this.m.r0 + this.m.w * 3) * STAP
      this.stand = this.doel = g.stand - dx / per
      const dt = Math.max(1, e.timeStamp - g.tijd) / 1000
      this.vaart = clamp(-(e.clientX - g.vorigX) / per / dt, -14, 14)
      g.vorigX = e.clientX
      g.tijd = e.timeStamp
      this.invoer()
    })
    const los = (e: PointerEvent) => {
      const g = this.greep
      if (!g) return
      this.greep = null
      if (g.ver) this.doel = Math.round(this.stand + this.vaart * 0.16)
      else if (e.type === 'pointerup') {
        const v = c.getBoundingClientRect()
        const i = this.raak(e.clientX - v.left, v.height - (e.clientY - v.top))
        if (i !== null) { this.doel = i; this.vrij = false; this.o.opKeuze?.(rond(i), true) }
      }
      this.invoer()
    }
    addEventListener('pointerup', los)
    addEventListener('pointercancel', los)
  }

  /** Draait langs de kortste weg naar deze kleur. */
  naar(index: number) {
    this.vrij = false
    const nu = Math.round(this.doel)
    let d = rond(index) - rond(nu)
    if (d > AANTAL / 2) d -= AANTAL
    if (d < -AANTAL / 2) d += AANTAL
    this.doel = nu + d
    this.invoer()
  }
  private raak(x: number, y: number) {
    const { cx, cy, r0, w } = this.m
    const r = Math.hypot(x - cx, y - cy)
    if (r < r0 * 0.95 || r > r0 + w * 8.4) return null
    return Math.round(this.stand + Math.atan2(x - cx, y - cy) / STAP)
  }

  protected indeling() {
    const { width: B, height: H } = this.r
    const smal = B < 700
    this.r.distance = 2600
    if (smal) {
      const w = clamp(B * 0.082, 27, 40)
      const r0 = B * 0.8
      this.m = { cx: B / 2, cy: H - 26 - (r0 + w * 6.5 * 1.22), r0, w, smal }
    } else {
      // het wiel mag links en rechts uit beeld lopen; zo blijft er in de naaf plaats voor de tekst
      const straal = Math.min(H, B * 0.5 + 140)
      const w = straal * 0.058
      this.m = { cx: B / 2, cy: H - 20 - straal, r0: straal - w * 6.5 * 1.24, w, smal }
    }
    this.canvas.parentElement!.style.setProperty('--naaf', `${Math.round(this.m.r0 * 2)}px`)
  }

  protected get haast() { return !!this.greep || Math.abs(this.doel - this.stand) > 0.01 }

  protected teken(dt: number) {
    const { r, m } = this
    if (!this.greep) {
      // veer naar de dichtstbijzijnde kleur
      if (this.o.still || rustig()) { this.stand = this.doel; this.vaart = 0 }
      else {
        this.vaart += ((this.doel - this.stand) * 62 - this.vaart * 13) * dt
        this.stand += this.vaart * dt
        if (Math.abs(this.doel - this.stand) < 0.0008 && Math.abs(this.vaart) < 0.01) { this.stand = this.doel; this.vaart = 0 }
      }
    }
    if (this.vrij) {
      const boven = rond(Math.round(this.stand))
      const vast = !this.greep && Math.abs(this.doel - this.stand) < 0.35
      if (vast || boven !== this.gemeld) this.o.opKeuze?.(boven, vast)
      this.gemeld = boven
      if (vast) this.vrij = false
    }

    r.begin('screen')
    const midden = Math.round(this.stand)
    const bereik = m.smal ? 3 : 4
    for (const schim of [true, false])
      for (let j = midden - bereik; j <= midden + bereik; j++) {
        const hoek = (j - this.stand) * STAP
        const spec = this.specs[rond(j)]
        const op = Math.exp(-((hoek / 0.2) ** 2))
        const w = m.w * (1 + 0.24 * op)
        const straal = m.r0 + (schim ? 0 : 5 * op)
        const x = m.cx + Math.sin(hoek) * straal
        const y = m.cy + Math.cos(hoek) * straal
        // onderaan, naast de naaf, lossen de nagels op voor ze de rand van het doek raken
        const alpha = m.smal ? 1 : clamp((1.52 - Math.abs(hoek)) / 0.26, 0, 1)
        if (alpha <= 0 || y < -w * 7 || x < -w * 8 || x > r.width + w * 8) continue
        if (schim) r.draw({ ...spec, len: spec.len + 0.25 }, { x: x + w * 0.16, y: y - w * (0.34 + 0.3 * op), z: -30, w: w * 1.16, rz: -hoek, alpha: 0.34 * alpha, schim: true })
        else r.draw(spec, { x, y, w, rz: -hoek, rx: 0.1 - 0.06 * op, alpha, tilt: [r.tilt[0] * 0.8 + hoek * 0.35, r.tilt[1] * 0.8 + Math.sin(r.time * 0.6 + j) * 0.06] })
      }
  }
}
