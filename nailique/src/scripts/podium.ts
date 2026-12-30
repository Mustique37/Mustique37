import { NailRenderer, hexToLinear, hexToRGB, type ProgrammaNaam, type RGB } from '../lib/gl/renderer'
import { lampAan, opPalet, palet, rustig } from './thema'

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const glad = (t: number) => t * t * (3 - 2 * t)
export const veer = (t: number) => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2
export const naar = (dt: number, tempo: number) => 1 - Math.exp(-dt * tempo)

const TINTEN = ['grond', 'licht', 'diep', 'inkt', 'accent'] as const
type Palet = Record<(typeof TINTEN)[number], RGB>
type Tinten = Record<(typeof TINTEN)[number], string>
const alsRGB = (p: Tinten) => Object.fromEntries(TINTEN.map((t) => [t, hexToRGB(p[t])])) as Palet

export interface PodiumOpties {
  /** Hoogste pixeldichtheid; de scène zakt zelf als het toestel het niet trekt. */
  maxDpr?: number
  /** Eén beeld per keer, voor het vooraf renderen van afbeeldingen. */
  still?: boolean
}

/**
 * Gemeenschappelijke basis van elke 3D-scène. Regelt laat opstarten, zichtbaarheid,
 * resolutie, paletovergang, lamp en kantelen. Een scène vult enkel indeling() en teken() in.
 */
export abstract class Podium {
  r!: NailRenderer
  protected kl = alsRGB(palet())
  private paletDoel = alsRGB(palet())
  protected kantel = { x: 0, y: 0, tx: 0, ty: 0, px: -1e4, py: -1e4 }
  protected zicht = false
  private raf = 0
  private vorig = 0
  private gemiddeld = 0.016
  private beelden = 0
  private kwaliteit = 1
  private laatsteInvoer = 0
  private maat = ''
  /** Uit zolang de grafische context er niet is of nog geladen wordt. */
  private gereed = false

  constructor(
    readonly canvas: HTMLCanvasElement,
    private programmas: ProgrammaNaam[],
    protected opties: PodiumOpties = {},
  ) {}

  protected abstract indeling(): void
  protected abstract teken(dt: number): void
  /** Eenmalig, zodra WebGL klaar is. */
  protected async voorbereiden(): Promise<void> {}
  /** Texturen; opnieuw nodig als het toestel de grafische context weggooit en teruggeeft. */
  protected async laden(): Promise<void> {}

  /** Start de scène zodra ze bijna in beeld komt. Zonder WebGL2 blijft het voorgerenderde beeld staan. */
  monteer(marge = '45% 0px') {
    const huis = this.canvas.parentElement!
    if (!NailRenderer.supported()) {
      huis.dataset.gl = 'nee'
      return
    }
    let bezig = false
    new IntersectionObserver(async (rij) => {
      this.zicht = rij[rij.length - 1].isIntersecting
      if (this.zicht && !bezig) {
        bezig = true
        try {
          await this.open()
          huis.dataset.gl = 'ja'
        } catch (fout) {
          console.warn(fout)
          huis.dataset.gl = 'nee'
          return
        }
      }
      if (this.r) this.vraag()
    }, { rootMargin: marge }).observe(this.canvas)
  }

  private async bouw() {
    const tijd = this.r?.time ?? 0
    const r = new NailRenderer(this.canvas, { preserve: this.opties.still })
    await r.klaar(...this.programmas)
    this.r = r
    r.time = tijd
    await this.laden()
  }

  async open() {
    await this.bouw()
    await this.voorbereiden()
    this.stelOp()
    this.bewaak()
    if (!this.opties.still) {
      new ResizeObserver(() => {
        const m = `${this.canvas.clientWidth}x${this.canvas.clientHeight}`
        if (m !== this.maat) { this.herschik(); this.vraag() }
      }).observe(this.canvas)
      document.addEventListener('visibilitychange', () => this.vraag())
      opPalet(() => { this.paletDoel = alsRGB(palet()); this.vraag() })
    }
    this.vraag()
  }

  /** Gooit het toestel de grafische context weg, dan neemt na twee tellen de vlakke versie over tot de 3D terug is. */
  private bewaak() {
    const toon = (gl: 'ja' | 'nee') => {
      this.canvas.parentElement!.dataset.gl = gl
      dispatchEvent(new Event('resize'))
    }
    const val = () => {
      setTimeout(() => {
        if (this.gereed) return
        // op de achtergrond is een verloren context normaal, die komt terug zodra de bezoeker terug is
        if (document.hidden) document.addEventListener('visibilitychange', val, { once: true })
        else toon('nee')
      }, 2000)
    }
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.gereed = false
      val()
    })
    this.canvas.addEventListener('webglcontextrestored', async () => {
      try {
        await this.bouw()
        toon('ja')
        this.stelOp()
        this.vraag()
      } catch (fout) {
        console.warn(fout)
        toon('nee')
      }
    })
  }

  private stelOp() {
    // kleur of lamp kan intussen veranderd zijn: een scène start pas als ze in beeld komt
    this.kl = alsRGB(palet())
    this.paletDoel = alsRGB(palet())
    this.r.lamp = lampAan() ? 1 : 0
    this.licht()
    this.herschik()
    this.gereed = true
  }

  herschik() {
    const b = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!b || !h) return
    this.maat = `${b}x${h}`
    this.r.resize(b, h, Math.min(devicePixelRatio || 1, this.opties.maxDpr ?? 1.75) * this.kwaliteit)
    this.indeling()
  }

  /** Vraagt minstens één nieuw beeld. */
  vraag() {
    if (this.gereed && !this.raf && !this.opties.still) this.raf = requestAnimationFrame(this.beeld)
  }
  protected invoer() {
    this.laatsteInvoer = performance.now()
    this.vraag()
  }

  private beeld = (t: number) => {
    this.raf = 0
    if (!this.zicht || !this.gereed || document.hidden) { this.vorig = 0; return }
    const verstreken = this.vorig ? (t - this.vorig) / 1000 : 0
    const stil = rustig()
    // wie gewoon leest, hoeft geen batterij te verliezen aan zestig beelden per seconde
    if (!stil && verstreken && verstreken < 0.028 && performance.now() - this.laatsteInvoer > 6000 && !this.haast) {
      this.raf = requestAnimationFrame(this.beeld)
      return
    }
    this.vorig = t
    this.meet(verstreken)
    this.stap(stil ? 10 : Math.min(verstreken || 0.016, 0.05))
    if (!stil) this.raf = requestAnimationFrame(this.beeld)
    else this.vorig = 0
  }
  /** Overgangen die vlot moeten blijven, ook zonder invoer. */
  protected get haast() { return false }

  stap(dt: number) {
    const { r, kantel: k } = this
    if (!rustig()) r.time += dt
    k.x += (k.tx - k.x) * naar(dt, 5)
    k.y += (k.ty - k.y) * naar(dt, 5)
    r.tilt = rustig() ? [0, 0] : [k.x, k.y]
    r.lamp += ((lampAan() ? 1 : 0) - r.lamp) * naar(dt, 6)
    const f = naar(dt, 7)
    for (const naam of TINTEN)
      for (let i = 0; i < 3; i++) this.kl[naam][i] += (this.paletDoel[naam][i] - this.kl[naam][i]) * f
    this.licht()
    this.teken(dt)
  }

  /** Het studiolicht neemt de kleur van de omgeving aan. */
  protected licht() {
    const lin = (c: RGB) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as RGB
    const g = lin(this.kl.grond), d = lin(this.kl.diep)
    this.r.sky = g.map((v) => v * 0.95 + 0.02) as RGB
    this.r.floor = d.map((v) => v * 0.6) as RGB
  }

  private meet(verstreken: number) {
    if (verstreken <= 0 || verstreken > 0.25) return
    this.gemiddeld += (verstreken - this.gemiddeld) * 0.07
    if (++this.beelden > 50 && this.gemiddeld > 0.03 && performance.now() - this.laatsteInvoer < 5000 && this.kwaliteit > 0.5) {
      this.kwaliteit *= 0.8
      this.beelden = 0
      this.herschik()
    }
  }

  protected volgAanwijzer(el: HTMLElement) {
    el.addEventListener('pointermove', (e) => {
      const v = this.canvas.getBoundingClientRect()
      this.kantel.px = e.clientX - v.left
      this.kantel.py = v.height - (e.clientY - v.top)
      this.kantel.tx = clamp((this.kantel.px / v.width) * 2 - 1, -1, 1)
      this.kantel.ty = clamp((this.kantel.py / v.height) * 2 - 1, -1, 1)
      this.invoer()
    }, { passive: true })
    el.addEventListener('pointerleave', () => { this.kantel.tx = this.kantel.ty = 0; this.kantel.px = this.kantel.py = -1e4 })
  }

  /** Voor voorgerenderde beelden: palet en lamp rechtstreeks zetten. */
  zetPalet(p: Tinten, lamp = 0) {
    this.kl = alsRGB(p)
    this.paletDoel = alsRGB(p)
    this.r.lamp = lamp
    this.licht()
  }
}

export { hexToLinear }
