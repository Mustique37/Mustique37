import { GROEPEN, type Groep, type GroepId, type RegelId } from '../config/behandelingen'

export interface Regel { id: RegelId; prijs: number; groep: Groep }
export const REGELS = Object.fromEntries(
  GROEPEN.flatMap((groep) => groep.regels.map((r) => [r.id, { ...r, groep }])),
) as Record<RegelId, Regel>
export const REGEL_IDS = Object.keys(REGELS) as RegelId[]
export type Keuze = RegelId[]

export const basisVan = (keuze: Keuze, waar: 'handen' | 'voeten') =>
  keuze.find((id) => REGELS[id].groep.waar === waar && REGELS[id].groep.soort === 'basis')

export const isBijwerking = (id: RegelId) => REGELS[id].groep.id === 'bijwerking'

/** Kan deze regel er nu bij? Extra's hebben een basis nodig, en sommige zitten al in de prijs. */
export function status(keuze: Keuze, id: RegelId): 'kan' | 'inbegrepen' | 'wacht' {
  const { groep } = REGELS[id]
  if (id === 'verwijderen' && keuze.includes('bij-ander')) return 'inbegrepen'
  if (groep.soort !== 'extra') return 'kan'
  const basis = basisVan(keuze, groep.waar)
  if (id === 'eelt') return basis === 'voet-soft' ? 'inbegrepen' : basis ? 'kan' : 'wacht'
  if (!basis || REGELS[basis].groep.id === 'manicure') return 'wacht'
  if (id === 'x-french' && basis.endsWith('-french')) return 'inbegrepen'
  return 'kan'
}

/** Van elke rij kan er maar één tegelijk. Een eigen set wordt bijgewerkt of verwijderd, nooit allebei. */
const NIET_SAMEN: RegelId[][] = [['x-simpel', 'x-uitgebreid'], ['bij-eigen', 'bij-ander'], ['bij-eigen', 'verwijderen']]

/** Haalt weg wat niet samen kan en zet alles in de volgorde van de prijslijst. */
export function opgekuist(ids: readonly string[]): Keuze {
  let keuze = REGEL_IDS.filter((id) => ids.includes(id))
  for (const waar of ['handen', 'voeten'] as const) {
    // de laatst aangeduide basis telt
    const laatste = [...ids].reverse().find((id) => { const r = REGELS[id as RegelId]; return r?.groep.waar === waar && r.groep.soort === 'basis' })
    keuze = keuze.filter((id) => REGELS[id].groep.waar !== waar || REGELS[id].groep.soort !== 'basis' || id === laatste)
  }
  for (const rij of NIET_SAMEN) {
    const laatste = [...ids].reverse().find((id) => rij.includes(id as RegelId))
    keuze = keuze.filter((id) => !rij.includes(id) || id === laatste)
  }
  return keuze.filter((id) => status(keuze, id) === 'kan')
}
export const wissel = (keuze: Keuze, id: RegelId): Keuze =>
  opgekuist(keuze.includes(id) ? keuze.filter((k) => k !== id) : [...keuze.filter((k) => k !== id), id])

export const totaal = (keuze: Keuze) => keuze.reduce((som, id) => som + REGELS[id].prijs, 0)

/** Laagste prijs over een of meer groepen, en of er meer dan één prijs is. */
export function vanafPrijs(ids: GroepId[]) {
  const prijzen = GROEPEN.filter((g) => ids.includes(g.id)).flatMap((g) => g.regels.map((r) => r.prijs))
  const laagste = Math.min(...prijzen)
  return { prijs: laagste, vanaf: prijzen.some((p) => p !== laagste) }
}

export const euro = (bedrag: number, locale: string) =>
  new Intl.NumberFormat(locale === 'en' ? 'en-BE' : locale, { style: 'currency', currency: 'EUR', minimumFractionDigits: 0 }).format(bedrag)

const SLEUTEL = 'nailique-keuze'
export function leesKeuze(): Keuze {
  try { return opgekuist(JSON.parse(localStorage.getItem(SLEUTEL) ?? '[]')) } catch { return [] }
}
export function bewaarKeuze(keuze: Keuze) {
  try { keuze.length ? localStorage.setItem(SLEUTEL, JSON.stringify(keuze)) : localStorage.removeItem(SLEUTEL) } catch { /* privémodus */ }
}

/** "BIAB full color met chrome en simpele nail art (bijwerking, set van Nailique) en een soft pedicure" */
export function inWoorden(keuze: Keuze, t: { regels: Record<RegelId, [string, string]>; met: string; en: string; beideAf: string }) {
  const som = (rij: string[]) => (rij.length < 2 ? rij.join('') : `${rij.slice(0, -1).join(', ')} ${t.en} ${rij[rij.length - 1]}`)
  const vol = (id: RegelId) => t.regels[id][1]
  const delen: string[] = []
  for (const waar of ['handen', 'voeten'] as const) {
    const basis = basisVan(keuze, waar)
    if (!basis) continue
    const extras = keuze.filter((id) => REGELS[id].groep.waar === waar && REGELS[id].groep.soort === 'extra')
    const erbij = extras.filter((id) => !isBijwerking(id)).map(vol)
    const bij = extras.find(isBijwerking)
    delen.push(vol(basis) + (erbij.length ? ` ${t.met} ${som(erbij)}` : '') + (bij ? ` (${vol(bij)})` : ''))
  }
  // vingers en tenen samen laten verwijderen wordt één stuk zin
  const beide = keuze.includes('verwijderen') && keuze.includes('voet-af')
  for (const id of keuze) if (REGELS[id].groep.soort === 'los' && !(beide && id === 'voet-af')) delen.push(beide && id === 'verwijderen' ? t.beideAf : vol(id))
  return som(delen)
}
