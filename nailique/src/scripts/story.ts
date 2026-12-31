import { AT_NA, QUEGENT } from '../config/woordmerk'
import type { Teksten } from '../i18n'
import { beschrijf, type Ontwerp } from '../lib/ontwerp'
import { omtrek } from '../lib/vorm'
import type { Atelier } from './atelier'
import { rollen } from '../lib/tokens'
import { palet } from './thema'

const B = 1080, H = 1920

/** Maakt van het ontwerp een beeld op storyformaat: de hand, de naam van de studio en wat er op de nagels zit. */
export async function bewaarStory(scene: Atelier, o: Ontwerp, t: Teksten) {
  await document.fonts.load('430 80px "Grenze Gotisch Variable"')
  const p = rollen(palet())
  const c = document.createElement('canvas')
  c.width = B
  c.height = H
  const k = c.getContext('2d')!
  k.fillStyle = p.wand
  k.fillRect(0, 0, B, H)

  // woordmerk als Instagramnaam
  const gat = 58, breed = 345, boven = 900
  const wd = (d: { kader: readonly number[] }) => d.kader[2] - d.kader[0]
  const tot = wd(AT_NA) + wd(QUEGENT) + 3 * breed + 4 * gat
  const s = (B - 220) / tot
  k.save()
  k.translate(110, 232)
  k.scale(s, s)
  k.fillStyle = p.inkt
  const teken = (pad: string, x: number, y: number) => { k.save(); k.translate(x, y); k.fill(new Path2D(pad)); k.restore() }
  teken(AT_NA.pad, -AT_NA.kader[0], boven)
  const x0 = wd(AT_NA) + gat
  teken(QUEGENT.pad, x0 + 3 * (breed + gat) - QUEGENT.kader[0], boven)
  ;([['amandel', 640], ['stiletto', 900], ['amandel', 590]] as const).forEach(([vorm, hoog], i) => {
    k.fillStyle = i === 1 ? p.inkt : p.accent
    teken(omtrek(vorm, hoog / (breed / 2), breed / 2, 0.9, 26), x0 + i * (breed + gat), boven - hoog)
  })
  k.restore()

  k.drawImage(scene.foto(B, 1500), 0, H - 1500)

  // Beschrijving in de lak onderaan. Instagram legt zijn knoppen over de bovenste en onderste 250 pixels.
  const v = k.createLinearGradient(0, 1310, 0, H)
  v.addColorStop(0, `${p.diep}00`)
  v.addColorStop(0.36, `${p.diep}e6`)
  v.addColorStop(0.6, p.diep)
  k.fillStyle = v
  k.fillRect(0, 1310, B, H - 1310)
  k.fillStyle = p['op-diep']
  k.textAlign = 'center'
  const breek = (maat: number) => {
    k.font = `430 ${maat}px "Grenze Gotisch Variable"`
    const regels = ['']
    for (const woord of beschrijf(o, t).split(' ')) {
      const langer = `${regels[regels.length - 1]} ${woord}`.trim()
      if (k.measureText(langer).width > B - 180) regels.push(woord)
      else regels[regels.length - 1] = langer
    }
    return regels
  }
  // een lange beschrijving krijgt kleinere letters, zodat de zin nooit halverwege stopt
  let maat = 54, regels = breek(maat)
  while (regels.length * maat > 180 && maat > 30) regels = breek((maat -= 4))
  regels.forEach((r, i) => k.fillText(r, B / 2, 1668 + (i - regels.length + 1) * maat * 1.12))

  const blob = await new Promise<Blob>((klaar, fout) => c.toBlob((b) => (b ? klaar(b) : fout(new Error('geen beeld'))), 'image/png'))
  const bestand = new File([blob], 'nailique-set.png', { type: 'image/png' })
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [bestand] })) {
    try { await navigator.share({ files: [bestand] }); return true } catch (f) { if ((f as Error).name === 'AbortError') return false }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = bestand.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  return true
}
