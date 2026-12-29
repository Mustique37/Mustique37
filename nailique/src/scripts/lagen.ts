import { hexToLinear, type NailPose, type NailSpec, type RGB } from '../lib/gl/renderer'
import { Podium, clamp, glad, mix, naar, type PodiumOpties } from './podium'
import { rustig } from './thema'
import { kleurVan } from '../config/kleuren'
import { kleurId, opPalet } from './thema'

export const AANTAL_LAGEN = 6

/** Zes lagen die een voor een op de nagel landen en op het einde samenvallen. */
export class Lagen extends Podium {
  /** 0 = enkel de eigen nagel, 5 = topcoat, 6 = alles samen. */
  stand = 0
  private getoond = 0
  private kleur: RGB = [0.5, 0.05, 0.1]
  private kunst: RGB = [1, 0.8, 0.85]

  constructor(canvas: HTMLCanvasElement, protected o: PodiumOpties = {}) {
    super(canvas, ['nagel'], o)
    this.neemKleur()
    if (!o.still) {
      this.volgAanwijzer(canvas)
      opPalet(() => this.neemKleur())
    }
  }
  private neemKleur() {
    const k = kleurVan(kleurId())
    this.kleur = hexToLinear(k.hex)
    this.kunst = hexToLinear(k.art)
  }

  protected indeling() { this.r.distance = 3000 }
  protected get haast() { return Math.abs(this.stand - this.getoond) > 0.004 }

  protected teken(dt: number) {
    const { r } = this
    const B = r.width, H = r.height
    const stil = this.o.still || rustig()
    this.getoond += (this.stand - this.getoond) * (stil ? 1 : naar(dt, 5.5))
    const s = this.getoond
    const samen = glad(clamp((s - 5.12) / 0.88))
    const len = 5.6
    // de stapel is ongeveer vijf nagelbreedtes hoog en zes breed
    const w = Math.min(H * 0.138, B * 0.126) * mix(1, 1.2, samen)
    const kier = mix(1.02, 0, samen)
    const wieg = stil ? 0 : Math.sin(r.time * 0.45) * 0.035
    // op zijn kant: de tip wijst naar rechts en de lagen drijven recht omhoog
    const ry = mix(-0.98, -0.34, samen) + r.tilt[1] * 0.08
    const rz = mix(-Math.PI / 2 + 0.2, -Math.PI / 2 + 0.5, samen) + wieg + r.tilt[0] * 0.05
    const rx = mix(0.16, 0.06, samen)
    // de stapel groeit langs de normaal van de nagel; schuif het midden mee terug
    const hoogte = Math.max(0, Math.min(s, 5)) * kier * w * 0.5
    const nx = Math.cos(rz) * Math.sin(ry) * Math.cos(rx) + Math.sin(rz) * Math.sin(rx)
    const ny = Math.sin(rz) * Math.sin(ry) * Math.cos(rx) - Math.cos(rz) * Math.sin(rx)
    const cx = B * 0.5 - nx * hoogte, cy = H * 0.5 - ny * hoogte

    const land = (i: number) => (i === 0 ? 1 : glad(clamp((s - i + 0.74) / 0.62)))
    const houding = (i: number, val = 0): NailPose => ({ x: cx, y: cy, w, rx, ry, rz, pivot: 0.5, arch: 0.55, lift: i * kier + val })
    // kortere lagen delen de nagelriem met de lange, niet het midden
    const kort = (p: NailPose, l: number): NailPose => ({ ...p, pivot: (0.5 * len) / l })
    const helder: RGB = [0.98, 0.93, 0.88]
    const natuur: NailSpec = { shape: 'ovaal', len: 3.6, a: hexToLinear('#EDB9A9'), b: hexToLinear('#FBEFE8'), finish: 'glans', art: 'french', seed: 0.3 }
    const lang = { shape: 'amandel' as const, len, seed: 0.5 }

    r.begin('screen')
    r.draw({ ...natuur, shape: 'amandel', len: mix(3.9, len, land(2)) }, { ...kort(houding(-0.9), mix(3.9, len, land(2))), y: cy - w * 0.5, w: w * 1.05, alpha: 0.7, schim: true })
    // zodra alles samenvalt, verdwijnt de eigen nagel onder de set
    if (samen < 0.55) r.draw(natuur, kort(houding(0, -samen * 0.6), 3.6))

    const l1 = land(1)
    if (l1 > 0.01 && samen < 0.55) r.draw({ ...natuur, art: 'effen', a: helder }, { ...kort(houding(1, (1 - l1) * 1.6), 3.6), ghost: 0.1, alpha: l1 * mix(1, 0.3, samen) })
    const l2 = land(2)
    if (l2 > 0.01 && samen < 0.8) r.draw({ ...lang, a: hexToLinear('#F3D2C0'), b: helder, finish: 'glans', art: 'effen' }, { ...houding(2, (1 - l2) * 1.6), ghost: mix(0.5, 0.35, samen), alpha: l2 })
    const l3 = clamp((s - 2.42) / 0.78)
    if (l3 > 0.01) r.draw({ ...lang, a: this.kleur, b: this.kunst, finish: samen > 0.02 ? 'glans' : 'mat', art: 'effen' }, { ...houding(3), veeg: l3 >= 1 ? 1 : l3 * 0.999 })
    const l4 = clamp((s - 3.42) / 0.78)
    if (l4 > 0.01) r.draw({ ...lang, a: this.kleur, b: this.kunst, finish: 'glans', art: 'azalea', seed: 0.34 }, { ...houding(4), lift: 4 * kier + 0.012, enkelArt: true, veeg: l4 >= 1 ? 1 : l4 * 0.999 })
    const l5 = land(5)
    if (l5 > 0.01) r.draw({ ...lang, a: [1, 1, 1], b: helder, finish: 'glans', art: 'effen' }, { ...houding(5, (1 - l5) * 1.6), lift: 5 * kier + (1 - l5) * 1.6 + 0.03, ghost: mix(0.06, 0.015, samen), alpha: l5 })
  }
}
