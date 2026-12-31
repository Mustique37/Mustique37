import type { Art, Finish, Shape } from '../lib/gl/renderer'

export interface Kleur {
  id: string
  /** De lak zelf. */
  hex: string
  /** Kleur voor de nail art op deze lak. */
  art: string
  finish: Finish
  /** Voorbeeldontwerp op de kleurwaaier. */
  ontwerp: Art
  vorm: Shape
  /** Telt op de prijslijst als nude in plaats van full color. */
  nude?: boolean
  /**
   * Zo kleurt de hele website mee: achtergrond, tekst, gedempte tekst, diep, accent, en de wand achter een hand.
   * De site draagt de gekozen lak, dus zonder eigen wand zouden de nagels in de achtergrond verdwijnen.
   */
  site: { grond: string; inkt: string; zacht: string; diep: string; accent: string; wand: string }
}

/**
 * Kleurkaart van Gent. Elke lak draagt de naam van een plek, smaak of verhaal uit de stad.
 * De verhalen zelf staan in de taalbestanden (src/i18n). De site opent in de eerste lak.
 * Nieuwe lakken altijd achteraan, dan blijven gedeelde ontwerpen kloppen.
 */
export const KLEUREN: Kleur[] = [
  { id: 'cuberdon', hex: '#7E123E', art: '#F6C6D2', finish: 'glans', ontwerp: 'effen', vorm: 'amandel',
    site: { grond: '#6A0F33', inkt: '#FBD3DC', zacht: '#E3A3B4', diep: '#3A0519', accent: '#FF5A4E', wand: '#460821' } },
  { id: 'azalea', hex: '#EE5A93', art: '#FFE3EA', finish: 'glans', ontwerp: 'azalea', vorm: 'amandel',
    site: { grond: '#F27BA8', inkt: '#4B0522', zacht: '#6F1238', diep: '#E05A92', accent: '#7A0C36', wand: '#FAA2C1' } },
  { id: 'dullegriet', hex: '#CF1B1F', art: '#FFD9D2', finish: 'glans', ontwerp: 'effen', vorm: 'ballerina',
    site: { grond: '#C5181D', inkt: '#FFE4DE', zacht: '#FFC4BA', diep: '#7E0A0E', accent: '#FFD166', wand: '#8E0C11' } },
  { id: 'patershol', hex: '#B4553A', art: '#F5DACB', finish: 'mat', ontwerp: 'trapgevel', vorm: 'ballerina',
    site: { grond: '#A4472E', inkt: '#FFE9DE', zacht: '#FBCDB9', diep: '#692613', accent: '#FFD9A0', wand: '#7E301B' } },
  { id: 'mosterd', hex: '#DDA01F', art: '#5A2A05', finish: 'glans', ontwerp: 'druppels', vorm: 'squoval',
    site: { grond: '#E3AC2E', inkt: '#3B1A04', zacht: '#5F330B', diep: '#BC8312', accent: '#7E123E', wand: '#F3D28C' } },
  { id: 'draak', hex: '#D9A441', art: '#FFF0C4', finish: 'chroom', ontwerp: 'effen', vorm: 'stiletto',
    site: { grond: '#8A5A12', inkt: '#FFF0CC', zacht: '#F6D591', diep: '#553404', accent: '#FFE08A', wand: '#8A5A12' } },
  { id: 'waterzooi', hex: '#E2BCA2', art: '#FFFDF8', finish: 'jelly', ontwerp: 'french', vorm: 'ovaal', nude: true,
    site: { grond: '#E9D6C7', inkt: '#3B2116', zacht: '#6B4735', diep: '#CDAE98', accent: '#8F3B2C', wand: '#F6EDE4' } },
  { id: 'leie', hex: '#0F4F55', art: '#CFEFEA', finish: 'kattenoog', ontwerp: 'effen', vorm: 'amandel',
    site: { grond: '#0E4147', inkt: '#D6F1EC', zacht: '#9CCFC9', diep: '#052327', accent: '#F4A9BE', wand: '#05282D' } },
  { id: 'gravensteen', hex: '#8B8F96', art: '#2C2F36', finish: 'kattenoog', ontwerp: 'effen', vorm: 'vierkant',
    site: { grond: '#565B64', inkt: '#F1F2F4', zacht: '#CDD1D8', diep: '#2B2E35', accent: '#F9C6D3', wand: '#565B64' } },
  { id: 'boekentoren', hex: '#EFE9EA', art: '#B9A9AE', finish: 'parelmoer', ontwerp: 'effen', vorm: 'ovaal',
    site: { grond: '#F1EAEC', inkt: '#40101F', zacht: '#6E3A4A', diep: '#D9C9CE', accent: '#B4143F', wand: '#E8B1BC' } },
  { id: 'lamgods', hex: '#8E0F1B', art: '#EFBF4A', finish: 'glans', ontwerp: 'bladgoud', vorm: 'amandel',
    site: { grond: '#7A0C16', inkt: '#FFE2C2', zacht: '#F0B79A', diep: '#430409', accent: '#F3C24F', wand: '#52050C' } },
  { id: 'werregaren', hex: '#3E57E0', art: '#F9BCD0', finish: 'mat', ontwerp: 'aura', vorm: 'amandel',
    site: { grond: '#3549C8', inkt: '#FFE0EA', zacht: '#D3D2FF', diep: '#1B2784', accent: '#FFD166', wand: '#2433A0' } },
  { id: 'feesten', hex: '#E0337A', art: '#FFE58A', finish: 'glitter', ontwerp: 'effen', vorm: 'stiletto',
    site: { grond: '#A8155A', inkt: '#FFE3F0', zacht: '#FFB9D8', diep: '#610632', accent: '#FFD84D', wand: '#9F1254' } },
  { id: 'kouter', hex: '#F7D9DE', art: '#D93A6A', finish: 'glans', ontwerp: 'azalea', vorm: 'squoval', nude: true,
    site: { grond: '#F8D7DF', inkt: '#55092A', zacht: '#7A2648', diep: '#EBB2C1', accent: '#C5181D', wand: '#F09FB5' } },
  { id: 'stropken', hex: '#C9781E', art: '#4A1D08', finish: 'jelly', ontwerp: 'schildpad', vorm: 'ballerina',
    site: { grond: '#8C4A0E', inkt: '#FFE8CF', zacht: '#F7C492', diep: '#4F2503', accent: '#FFC46B', wand: '#8C4A0E' } },
  { id: 'drietorens', hex: '#F3BFCB', art: '#5C0D2C', finish: 'glans', ontwerp: 'torens', vorm: 'amandel', nude: true,
    site: { grond: '#F4B9C8', inkt: '#4A0722', zacht: '#671638', diep: '#DE8BA3', accent: '#A01045', wand: '#E887A4' } },
  { id: 'stoverij', hex: '#5E3420', art: '#F0D9BF', finish: 'glans', ontwerp: 'effen', vorm: 'amandel',
    site: { grond: '#4E2C1C', inkt: '#F4E3CD', zacht: '#D6BA9E', diep: '#28150C', accent: '#EDA85F', wand: '#2E180E' } },
  { id: 'overpoort', hex: '#171210', art: '#F3E9DA', finish: 'glans', ontwerp: 'steentjes', vorm: 'ballerina',
    site: { grond: '#1B1614', inkt: '#F3E9DA', zacht: '#C7B9A8', diep: '#080606', accent: '#D8A878', wand: '#41342B' } },
]

export const STANDAARD = KLEUREN[0]
export const kleurVan = (id: string) => KLEUREN.find((k) => k.id === id) ?? STANDAARD

/** Het palet onder de lamp: violet licht, fluorescerende accenten. */
export const NACHT: Kleur['site'] = { grond: '#0E0628', inkt: '#DCD0FF', zacht: '#A595DE', diep: '#060114', accent: '#FF5CB0', wand: '#0E0628' }
