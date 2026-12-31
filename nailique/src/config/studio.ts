/**
 * Alles wat over de studio zelf gaat, op één plek.
 *
 * voorstel = true: de studio heeft de site nog niet nagekeken. Zoekmachines krijgen dan de vraag
 * om haar niet te tonen, en in de voettekst staat dat het een voorstel is.
 * Zet dit pas op false als de teksten zijn nagelezen en de bedrijfsgegevens zijn ingevuld.
 */
export const STUDIO = {
  voorstel: true,
  naam: 'Nailique',
  stad: 'Gent',
  instagram: 'nailiquegent',

  /** Van de eigen prijslijst van de studio. */
  thuisstudio: true,
  betalen: ['cash'] as string[],

  /** null = nog in te vullen door de studio. Een leeg veld wordt nooit door iets verzonnens vervangen. */
  /** Een thuisstudio hoeft haar adres hier niet te tonen; klanten krijgen het via Instagram. */
  adres: null as null | { straat: string; postcode: string; gemeente: string },
  uren: null as null | { dag: 0 | 1 | 2 | 3 | 4 | 5 | 6; van: string; tot: string }[],
  telefoon: null as null | string,
  email: null as null | string,
  bedrijf: null as null | { naam: string; ondernemingsnummer: string; adres: string },
}

export const INSTAGRAM = `https://www.instagram.com/${STUDIO.instagram}/`
export const INSTAGRAM_BERICHT = `https://ig.me/m/${STUDIO.instagram}`
