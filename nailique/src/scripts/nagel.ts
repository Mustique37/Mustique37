import { SHAPES, type NailPose, type NailRenderer, type NailSpec } from '../lib/gl/renderer'

const parameters = (s: NailSpec['shape']) => (typeof s === 'string' ? SHAPES[s] : s)
const zelfdeLak = (p: NailSpec, q: NailSpec) =>
  p.art === q.art && p.finish === q.finish && p.seed === q.seed && p.a.every((v, i) => v === q.a[i]) && p.b.every((v, i) => v === q.b[i])

/** Een nagel die beweegt: vorm en lengte vloeien over, nieuwe lak wordt er met de kwast op gezet. */
export class Nagel {
  private van: NailSpec
  private vorm: number[]
  private lenV = 0
  len: number
  veeg = 1

  constructor(public spec: NailSpec) {
    this.van = spec
    this.vorm = [...parameters(spec.shape)]
    this.len = spec.len
  }

  zet(spec: NailSpec, meteen = false) {
    if (meteen) {
      this.spec = this.van = spec
      this.vorm = [...parameters(spec.shape)]
      this.len = spec.len
      this.veeg = 1
      return
    }
    if (!zelfdeLak(spec, this.spec)) {
      if (this.veeg > 0.35) this.van = this.spec
      this.veeg = 0
    }
    this.spec = spec
  }

  stap(dt: number) {
    const doel = parameters(this.spec.shape)
    const k = 1 - Math.exp(-dt * 9)
    for (let i = 0; i < 6; i++) this.vorm[i] += (doel[i] - this.vorm[i]) * k
    this.lenV += ((this.spec.len - this.len) * 130 - this.lenV * 17) * dt
    this.len += this.lenV * dt
    if (this.veeg < 1) this.veeg = Math.min(1, this.veeg + dt / 0.62)
  }

  /** Nog in beweging? */
  get bezig() {
    return this.veeg < 1 || Math.abs(this.lenV) > 0.002 || Math.abs(this.spec.len - this.len) > 0.002
  }

  teken(r: NailRenderer, pose: NailPose, len = this.len) {
    if (this.veeg >= 1) return r.draw({ ...this.spec, shape: this.vorm, len }, pose)
    const t = 1 - (1 - this.veeg) ** 2
    r.draw({ ...this.van, shape: this.vorm, len }, pose)
    r.draw({ ...this.spec, shape: this.vorm, len }, { ...pose, veeg: t * 0.999 })
  }
}
