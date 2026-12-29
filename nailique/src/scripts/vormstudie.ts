import { type NailSpec, type RGB, type Shape } from '../lib/gl/renderer'
import { Nagel } from './nagel'
import { Podium, clamp, type PodiumOpties } from './podium'
import { rustig } from './thema'

/** Kortste lengte waarop de vorm nog zichzelf is, in halve nagelbreedtes. */
export const MINIMUM: Record<Shape, number> = { ovaal: 5, amandel: 6, squoval: 5, vierkant: 5, ballerina: 6.8, stiletto: 7.8 }
export const LANGST = 10.6
export const KORTST = 5

export interface VormOpties extends PodiumOpties { opLengte?: (len: number) => void }

/** Eén reusachtige nagel, liggend, met een tip die je kan uittrekken. */
export class Vormstudie extends Podium {
  private nagel: Nagel
  private greep = false
  private m = { x0: 0, y: 0, w: 100, per: 100 }

  constructor(canvas: HTMLCanvasElement, vorm: Shape, protected o: VormOpties = {}) {
    super(canvas, ['nagel'], o)
    this.nagel = new Nagel({ shape: vorm, len: 7, a: [1, 1, 1], b: [1, 1, 1], finish: 'glans', art: 'effen', seed: 0.32 })
    if (!o.still) this.luister()
  }

  private luister() {
    const c = this.canvas
    this.volgAanwijzer(c)
    const len = (e: PointerEvent) => (e.clientX - c.getBoundingClientRect().left - this.m.x0) / this.m.per
    c.addEventListener('pointerdown', (e) => {
      if (!this.r || e.button) return
      if (Math.abs(len(e) - this.nagel.len) > 2.6) return
      this.greep = true
      c.setPointerCapture(e.pointerId)
      c.style.cursor = 'grabbing'
    })
    c.addEventListener('pointermove', (e) => {
      if (!this.r) return
      if (!this.greep) { c.style.cursor = Math.abs(len(e) - this.nagel.len) < 2.6 ? 'grab' : ''; return }
      this.lengte(len(e) - 0.4)
      this.o.opLengte?.(this.nagel.spec.len)
    })
    const los = () => { this.greep = false; c.style.cursor = '' }
    c.addEventListener('pointerup', los)
    c.addEventListener('pointercancel', los)
  }

  get len() { return this.nagel.spec.len }
  lengte(len: number) {
    this.zet({ len: clamp(len, KORTST, LANGST) })
  }
  vorm(shape: Shape) {
    this.zet({ shape, len: Math.max(this.nagel.spec.len, MINIMUM[shape]) })
    this.o.opLengte?.(this.nagel.spec.len)
  }
  private zet(deel: Partial<NailSpec>) {
    this.nagel.zet({ ...this.nagel.spec, ...deel }, !this.r || rustig())
    this.invoer()
  }

  protected indeling() {
    const { width: B, height: H } = this.r
    const smal = B < 700
    const w = smal ? Math.min(H * 0.31, B * 0.25) : Math.min(H * 0.35, B * 0.135)
    // de langste nagel eindigt net binnen beeld, de riem valt links buiten beeld
    const per = w
    this.m = { x0: B * (smal ? 0.94 : 0.95) - LANGST * per, y: H * 0.52, w, per }
    this.r.distance = 3200
  }

  protected get haast() { return this.nagel.bezig || this.greep }

  protected teken(dt: number) {
    const { r, m, nagel } = this
    nagel.stap(dt)
    // de nagel neemt de tekstkleur aan, dus hij steekt altijd af tegen de ondergrond
    const lin = this.kl.inkt.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as RGB
    nagel.spec = { ...nagel.spec, a: lin.map((v) => v * 0.93) as RGB }
    const pose = { x: m.x0, y: m.y, w: m.w, rz: -Math.PI / 2, rx: -0.03, ry: 0.0, arch: 0.62, cuticle: 0.9 }
    r.begin('screen')
    nagel.teken(r, { ...pose, x: pose.x + m.w * 0.1, y: pose.y - m.w * 0.42, z: -60, w: m.w * 1.12, alpha: 0.6, schim: true })
    nagel.teken(r, { ...pose, tilt: [r.tilt[1] * 0.5 + 0.1 * Math.sin(r.time * 0.5), -r.tilt[0] * 0.7] })
  }
}
