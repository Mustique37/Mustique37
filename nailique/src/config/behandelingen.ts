/**
 * De prijslijst van Nailique, overgenomen uit de eigen lijsten van de studio op Instagram
 * (nagels en pedicure, oktober 2026). De bijwerking staat niet op die lijsten en is er later bij gekomen.
 * Prijzen in euro.
 *
 * Namen en uitleg staan per taal in src/i18n. Een prijs aanpassen doe je enkel hier: de kaart,
 * het totaal, het atelier, het bericht en de gegevens voor zoekmachines volgen vanzelf.
 * De duur staat niet op de lijst van de studio en dus ook niet op de site.
 */
export type RegelId =
  | 'manicure'
  | 'biab-nude' | 'biab-color' | 'biab-french'
  | 'gel-nude' | 'gel-color' | 'gel-french'
  | 'x-french' | 'x-chrome' | 'x-babyboom' | 'x-simpel' | 'x-uitgebreid'
  | 'bij-eigen' | 'bij-ander'
  | 'verwijderen'
  | 'voet-soft' | 'voet-color' | 'voet-naturel' | 'voet-french' | 'voet-chrome'
  | 'eelt'
  | 'voet-af'
export type GroepId = 'manicure' | 'biab' | 'gel' | 'extras' | 'bijwerking' | 'verwijderen' | 'pedicure' | 'pedicurebiab' | 'eelt' | 'voetaf'
export type Waar = 'handen' | 'voeten'

export interface Groep {
  id: GroepId
  waar: Waar
  /** basis: één per paar handen of voeten. extra: komt bovenop een basis. los: kan altijd. */
  soort: 'basis' | 'extra' | 'los'
  regels: { id: RegelId; prijs: number }[]
  /** Na hoeveel weken een volgende beurt zinvol is (richtlijn voor de planner). */
  weken?: [number, number]
}

export const GROEPEN: Groep[] = [
  { id: 'manicure', waar: 'handen', soort: 'basis', regels: [{ id: 'manicure', prijs: 20 }] },
  { id: 'biab', waar: 'handen', soort: 'basis', weken: [3, 4], regels: [
    { id: 'biab-nude', prijs: 40 }, { id: 'biab-color', prijs: 50 }, { id: 'biab-french', prijs: 50 }] },
  { id: 'gel', waar: 'handen', soort: 'basis', weken: [3, 4], regels: [
    { id: 'gel-nude', prijs: 50 }, { id: 'gel-color', prijs: 50 }, { id: 'gel-french', prijs: 60 }] },
  { id: 'extras', waar: 'handen', soort: 'extra', regels: [
    { id: 'x-french', prijs: 10 }, { id: 'x-chrome', prijs: 10 }, { id: 'x-babyboom', prijs: 10 },
    { id: 'x-simpel', prijs: 5 }, { id: 'x-uitgebreid', prijs: 10 }] },
  // toeslag bovenop BIAB of gelverlenging: geen voor een set van de studio zelf, wel voor een set van een ander salon (verwijderen inbegrepen)
  { id: 'bijwerking', waar: 'handen', soort: 'extra', regels: [{ id: 'bij-eigen', prijs: 0 }, { id: 'bij-ander', prijs: 20 }] },
  { id: 'verwijderen', waar: 'handen', soort: 'los', regels: [{ id: 'verwijderen', prijs: 20 }] },

  { id: 'pedicure', waar: 'voeten', soort: 'basis', weken: [4, 6], regels: [
    { id: 'voet-soft', prijs: 40 }, { id: 'voet-color', prijs: 40 }] },
  { id: 'pedicurebiab', waar: 'voeten', soort: 'basis', weken: [4, 5], regels: [
    { id: 'voet-naturel', prijs: 50 }, { id: 'voet-french', prijs: 50 }, { id: 'voet-chrome', prijs: 50 }] },
  { id: 'eelt', waar: 'voeten', soort: 'extra', regels: [{ id: 'eelt', prijs: 10 }] },
  { id: 'voetaf', waar: 'voeten', soort: 'los', regels: [{ id: 'voet-af', prijs: 20 }] },
]

/** De zes rijen op de voorpagina: welke groepen samen één rij vormen. */
export const HOOFDRIJEN: { id: GroepId; van: GroepId[] }[] = [
  { id: 'manicure', van: ['manicure'] },
  { id: 'biab', van: ['biab'] },
  { id: 'gel', van: ['gel'] },
  { id: 'extras', van: ['extras'] },
  { id: 'pedicure', van: ['pedicure', 'pedicurebiab'] },
  { id: 'verwijderen', van: ['verwijderen', 'voetaf'] },
]
