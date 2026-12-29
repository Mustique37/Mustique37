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
  /** Wat op de site bruin is, neemt deze tinten over: knoppen, de lakvijver met de donkere vlakken, en het accent daarop. */
  site: Tint
}
export interface Tint { accent: string; diep: string; gloed: string }
export interface Studio { grond: string; licht: string; inkt: string; zacht: string }

/** De studio zelf: beige achtergronden in twee tinten en zwarte letters. Dit blijft altijd staan, welke lak er ook gekozen is. */
export const STUDIOKLEUREN: Studio = { grond: '#E6D7C1', licht: '#F3E9DA', inkt: '#14100D', zacht: '#5B4A3C' }

/** De lak waarmee de site opent: bruin. */
const EERSTE = 'stoverij'

/**
 * Kleurkaart van Gent. Elke lak draagt de naam van een plek, smaak of verhaal uit de stad.
 * De verhalen zelf staan in de taalbestanden (src/i18n). Nieuwe lakken altijd achteraan, dan blijven gedeelde ontwerpen kloppen.
 */
export const KLEUREN: Kleur[] = [
  { id: 'cuberdon', hex: '#7E123E', art: '#F6C6D2', finish: 'glans', ontwerp: 'effen', vorm: 'amandel',
    site: { accent: '#8A1746', diep: '#3A0519', gloed: '#FF7A6B' } },
  { id: 'azalea', hex: '#EE5A93', art: '#FFE3EA', finish: 'glans', ontwerp: 'azalea', vorm: 'amandel',
    site: { accent: '#C2326C', diep: '#5E0F32', gloed: '#FF9CC0' } },
  { id: 'dullegriet', hex: '#CF1B1F', art: '#FFD9D2', finish: 'glans', ontwerp: 'effen', vorm: 'ballerina',
    site: { accent: '#C5181D', diep: '#5E080B', gloed: '#FF9C8A' } },
  { id: 'patershol', hex: '#B4553A', art: '#F5DACB', finish: 'mat', ontwerp: 'trapgevel', vorm: 'ballerina',
    site: { accent: '#A4472E', diep: '#4F1D0F', gloed: '#F0A07F' } },
  { id: 'mosterd', hex: '#DDA01F', art: '#5A2A05', finish: 'glans', ontwerp: 'druppels', vorm: 'squoval',
    site: { accent: '#8F6206', diep: '#4A3003', gloed: '#E9B53A' } },
  { id: 'draak', hex: '#D9A441', art: '#FFF0C4', finish: 'chroom', ontwerp: 'effen', vorm: 'stiletto',
    site: { accent: '#8A5A12', diep: '#3F2703', gloed: '#E7BC62' } },
  { id: 'waterzooi', hex: '#E2BCA2', art: '#FFFDF8', finish: 'jelly', ontwerp: 'french', vorm: 'ovaal', nude: true,
    site: { accent: '#9A6448', diep: '#5A3A2A', gloed: '#EBC9AE' } },
  { id: 'leie', hex: '#0F4F55', art: '#CFEFEA', finish: 'kattenoog', ontwerp: 'effen', vorm: 'amandel',
    site: { accent: '#0F5158', diep: '#052D32', gloed: '#7FCFC8' } },
  { id: 'gravensteen', hex: '#8B8F96', art: '#2C2F36', finish: 'kattenoog', ontwerp: 'effen', vorm: 'vierkant',
    site: { accent: '#565B64', diep: '#2B2E35', gloed: '#BFC4CC' } },
  { id: 'boekentoren', hex: '#EFE9EA', art: '#B9A9AE', finish: 'parelmoer', ontwerp: 'effen', vorm: 'ovaal',
    site: { accent: '#7C6C72', diep: '#40363A', gloed: '#F1EAEC' } },
  { id: 'lamgods', hex: '#8E0F1B', art: '#EFBF4A', finish: 'glans', ontwerp: 'bladgoud', vorm: 'amandel',
    site: { accent: '#8E0F1B', diep: '#430409', gloed: '#F3C24F' } },
  { id: 'werregaren', hex: '#F4B3C9', art: '#3E57E0', finish: 'mat', ontwerp: 'aura', vorm: 'amandel',
    site: { accent: '#3549C8', diep: '#16206B', gloed: '#F4B3C9' } },
  { id: 'feesten', hex: '#E0337A', art: '#FFE58A', finish: 'glitter', ontwerp: 'effen', vorm: 'stiletto',
    site: { accent: '#B5175F', diep: '#560530', gloed: '#FF8FC0' } },
  { id: 'kouter', hex: '#F7D9DE', art: '#D93A6A', finish: 'glans', ontwerp: 'azalea', vorm: 'squoval', nude: true,
    site: { accent: '#A8466A', diep: '#5C1F38', gloed: '#F7C9D2' } },
  { id: 'stropken', hex: '#C9781E', art: '#4A1D08', finish: 'jelly', ontwerp: 'schildpad', vorm: 'ballerina',
    site: { accent: '#9C5410', diep: '#462003', gloed: '#F0A94E' } },
  { id: 'drietorens', hex: '#F3BFCB', art: '#5C0D2C', finish: 'glans', ontwerp: 'torens', vorm: 'amandel', nude: true,
    site: { accent: '#A83358', diep: '#4A0722', gloed: '#F3BFCB' } },
  { id: 'stoverij', hex: '#5E3420', art: '#F0D9BF', finish: 'glans', ontwerp: 'effen', vorm: 'amandel',
    site: { accent: '#74482F', diep: '#38211A', gloed: '#D9A97F' } },
  { id: 'overpoort', hex: '#171210', art: '#F3E9DA', finish: 'glans', ontwerp: 'steentjes', vorm: 'ballerina',
    site: { accent: '#1F1815', diep: '#100C0A', gloed: '#E0C8A8' } },
]

export const STANDAARD = KLEUREN.find((k) => k.id === EERSTE)!
export const kleurVan = (id: string) => KLEUREN.find((k) => k.id === id) ?? STANDAARD

/** De volgorde waarin bezoekers de lakken zien: naast het bruin eerst zwart, brons, beige en wit, daarna van rood over roze naar koel. */
export const KLEURKAART = [
  'stoverij', 'overpoort', 'patershol', 'mosterd', 'lamgods', 'dullegriet', 'cuberdon', 'feesten', 'azalea',
  'werregaren', 'drietorens', 'kouter', 'leie', 'gravensteen', 'boekentoren', 'waterzooi', 'draak', 'stropken',
].map(kleurVan)

/** Het palet onder de lamp: violet licht, fluorescerende accenten. */
export const NACHT: Studio & Tint = { grond: '#0E0628', licht: '#1C1044', inkt: '#DCD0FF', zacht: '#A595DE', diep: '#060114', accent: '#FF5CB0', gloed: '#FF5CB0' }
