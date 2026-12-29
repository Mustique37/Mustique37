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
  /** Zo kleurt de hele website mee: achtergrond, tekst, gedempte tekst, diep, accent. */
  site: { grond: string; inkt: string; zacht: string; diep: string; accent: string }
}

/**
 * Kleurkaart van Gent. Elke lak draagt de naam van een plek, smaak of verhaal uit de stad.
 * De verhalen zelf staan in de taalbestanden (src/i18n).
 */
export const KLEUREN: Kleur[] = [
  { id: 'cuberdon', hex: '#7E123E', art: '#F6C6D2', finish: 'glans', ontwerp: 'effen', vorm: 'amandel',
    site: { grond: '#6A0F33', inkt: '#FBD3DC', zacht: '#E3A3B4', diep: '#3A0519', accent: '#FF5A4E' } },
  { id: 'azalea', hex: '#EE5A93', art: '#FFE3EA', finish: 'glans', ontwerp: 'azalea', vorm: 'amandel',
    site: { grond: '#F27BA8', inkt: '#4B0522', zacht: '#6F1238', diep: '#D94C84', accent: '#7A0C36' } },
  { id: 'dullegriet', hex: '#CF1B1F', art: '#FFD9D2', finish: 'glans', ontwerp: 'effen', vorm: 'ballerina',
    site: { grond: '#C5181D', inkt: '#FFE4DE', zacht: '#FFC4BA', diep: '#7E0A0E', accent: '#FFD166' } },
  { id: 'patershol', hex: '#B4553A', art: '#F5DACB', finish: 'mat', ontwerp: 'trapgevel', vorm: 'ballerina',
    site: { grond: '#A4472E', inkt: '#FFE9DE', zacht: '#FBCDB9', diep: '#692613', accent: '#FFD9A0' } },
  { id: 'mosterd', hex: '#DDA01F', art: '#5A2A05', finish: 'glans', ontwerp: 'druppels', vorm: 'squoval',
    site: { grond: '#E3AC2E', inkt: '#3B1A04', zacht: '#5F330B', diep: '#BC8312', accent: '#7E123E' } },
  { id: 'draak', hex: '#D9A441', art: '#FFF0C4', finish: 'chroom', ontwerp: 'effen', vorm: 'stiletto',
    site: { grond: '#8A5A12', inkt: '#FFF0CC', zacht: '#F6D591', diep: '#553404', accent: '#FFE08A' } },
  { id: 'waterzooi', hex: '#E2BCA2', art: '#FFFDF8', finish: 'jelly', ontwerp: 'french', vorm: 'ovaal', nude: true,
    site: { grond: '#E9D6C7', inkt: '#3B2116', zacht: '#6B4735', diep: '#CDAE98', accent: '#8F3B2C' } },
  { id: 'leie', hex: '#0F4F55', art: '#CFEFEA', finish: 'kattenoog', ontwerp: 'effen', vorm: 'amandel',
    site: { grond: '#0E4147', inkt: '#D6F1EC', zacht: '#9CCFC9', diep: '#052327', accent: '#F4A9BE' } },
  { id: 'gravensteen', hex: '#8B8F96', art: '#2C2F36', finish: 'kattenoog', ontwerp: 'effen', vorm: 'vierkant',
    site: { grond: '#565B64', inkt: '#F1F2F4', zacht: '#CDD1D8', diep: '#2B2E35', accent: '#F9C6D3' } },
  { id: 'boekentoren', hex: '#EFE9EA', art: '#B9A9AE', finish: 'parelmoer', ontwerp: 'effen', vorm: 'ovaal',
    site: { grond: '#F1EAEC', inkt: '#40101F', zacht: '#6E3A4A', diep: '#D9C9CE', accent: '#B4143F' } },
  { id: 'lamgods', hex: '#8E0F1B', art: '#EFBF4A', finish: 'glans', ontwerp: 'bladgoud', vorm: 'amandel',
    site: { grond: '#7A0C16', inkt: '#FFE2C2', zacht: '#F0B79A', diep: '#430409', accent: '#F3C24F' } },
  { id: 'werregaren', hex: '#F4B3C9', art: '#3E57E0', finish: 'mat', ontwerp: 'aura', vorm: 'amandel',
    site: { grond: '#3549C8', inkt: '#FFE0EA', zacht: '#D3D2FF', diep: '#1B2784', accent: '#FFD166' } },
  { id: 'feesten', hex: '#E0337A', art: '#FFE58A', finish: 'glitter', ontwerp: 'effen', vorm: 'stiletto',
    site: { grond: '#A8155A', inkt: '#FFE3F0', zacht: '#FFB9D8', diep: '#610632', accent: '#FFD84D' } },
  { id: 'kouter', hex: '#F7D9DE', art: '#D93A6A', finish: 'glans', ontwerp: 'azalea', vorm: 'squoval', nude: true,
    site: { grond: '#F8D7DF', inkt: '#55092A', zacht: '#7E2A4C', diep: '#EBB2C1', accent: '#C5181D' } },
  { id: 'stropken', hex: '#C9781E', art: '#4A1D08', finish: 'jelly', ontwerp: 'schildpad', vorm: 'ballerina',
    site: { grond: '#8C4A0E', inkt: '#FFE8CF', zacht: '#F7C492', diep: '#4F2503', accent: '#FFC46B' } },
  { id: 'drietorens', hex: '#F3BFCB', art: '#5C0D2C', finish: 'glans', ontwerp: 'torens', vorm: 'amandel', nude: true,
    site: { grond: '#F4B9C8', inkt: '#4A0722', zacht: '#742043', diep: '#DE8BA3', accent: '#A01045' } },
]

export const kleurVan = (id: string) => KLEUREN.find((k) => k.id === id) ?? KLEUREN[0]

/** Het palet onder de lamp: violet licht, fluorescerende accenten. */
export const NACHT: Kleur['site'] = { grond: '#0E0628', inkt: '#DCD0FF', zacht: '#A595DE', diep: '#060114', accent: '#FF5CB0' }
