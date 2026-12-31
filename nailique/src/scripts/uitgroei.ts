import type { GroepId } from '../config/behandelingen'
import { kleurVan } from '../config/kleuren'
import { hexToLinear, type NailSpec } from '../lib/gl/renderer'
import { Podium, naar } from './podium'
import { kleurId, rustig } from './thema'

const NATUUR = hexToLinear('#EDB9A9')
/** Groei per week in halve nagelbreedtes: een vingernagel haalt zo'n 3,5 mm per maand, een teennagel ongeveer de helft. */
const VINGER = 0.135, TEEN = 0.05

/** Eén nagel die uitgroeit: de lak schuift mee naar voren, bij de riem komt de eigen nagel piepen. */
export class Uitgroei extends Podium {
  weken = 0
  soort: GroepId = 'biab'
  private groei = 0

  constructor(canvas: HTMLCanvasElement) {
    super(canvas, ['nagel'])
  }
  protected async voorbereiden() { this.volgAanwijzer(this.canvas) }
  toon(soort: GroepId, weken: number) {
    this.soort = soort
    this.weken = weken
    if (this.r) this.invoer()
  }
  protected get haast() { return Math.abs(this.weken - this.groei) > 0.02 }
  protected indeling() { this.r.distance = 2400 }

  protected teken(dt: number) {
    const { r } = this
    this.groei += (this.weken - this.groei) * naar(dt, 4.5)
    const teen = this.soort.startsWith('pedicure')
    const over = Math.max(0, this.groei * (teen ? TEEN : VINGER))
    const basis = teen ? 2.5 : this.soort === 'gel' ? 6.2 : 4.6
    const len = basis + over
    const kleur = kleurVan(kleurId())
    const vorm = teen ? 'squoval' : this.soort === 'gel' ? 'ballerina' : 'amandel'
    const eigen: NailSpec = { shape: vorm, len, a: NATUUR, b: [0.95, 0.85, 0.78], finish: 'glans', art: 'effen', seed: 0.3 }
    const lak: NailSpec = { ...eigen, a: hexToLinear(kleur.hex), b: hexToLinear(kleur.art), finish: kleur.finish, seed: 0.42 }
    const w = Math.min(r.width * 0.34, (r.height * 0.9) / (basis + 0.95), 150)
    const adem = rustig() ? 0 : Math.sin(r.time * 0.6) * 0.025
    const pose = { x: r.width / 2, y: r.height * 0.05, w, pivot: 0, rx: 0.1 - r.tilt[1] * 0.1, ry: -0.24 + r.tilt[0] * 0.28 + adem, rz: -0.08, arch: 0.6, cuticle: teen ? 0.7 : 0.9 }
    r.begin('screen')
    r.draw(eigen, pose)
    r.draw(lak, over < 0.03 ? pose : { ...pose, veeg: -(over + 0.18) / len })
  }
}
