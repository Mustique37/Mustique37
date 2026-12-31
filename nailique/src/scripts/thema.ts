import { KLEUREN, NACHT, kleurVan } from '../config/kleuren'

/** Kleur, lamp en beweging staan als data-attributen op <html>; de stylesheet doet de rest. */
const wortel = document.documentElement
const minder = matchMedia('(prefers-reduced-motion: reduce)')

export const GEBEURTENIS = 'nailique:palet'
const meld = () => {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palet().grond)
  document.dispatchEvent(new CustomEvent(GEBEURTENIS))
}
const bewaar = (sleutel: string, waarde: string | null) => {
  try {
    if (waarde === null) localStorage.removeItem(sleutel)
    else localStorage.setItem(sleutel, waarde)
  } catch { /* privémodus: dan onthouden we het niet */ }
}

export const kleurId = () => kleurVan(wortel.dataset.kleur ?? '').id
export const lampAan = () => wortel.dataset.lamp === 'aan'
export const palet = () => (lampAan() ? NACHT : kleurVan(kleurId()).site)
export const rustig = () => minder.matches || wortel.dataset.beweging === 'uit'

/** Lakt de hele site. Onder de lamp zie je geen lakkleuren, dus wie een kleur kiest, zet de lamp uit. */
export function zetKleur(id: string) {
  if (!KLEUREN.some((k) => k.id === id) || (id === kleurId() && !lampAan())) return
  wortel.dataset.kleur = id
  delete wortel.dataset.lamp
  bewaar('nailique-kleur', id)
  meld()
}
export function zetLamp(aan: boolean) {
  if (aan) wortel.dataset.lamp = 'aan'
  else delete wortel.dataset.lamp
  meld()
}
export function zetBeweging(aan: boolean) {
  if (aan) delete wortel.dataset.beweging
  else wortel.dataset.beweging = 'uit'
  bewaar('nailique-beweging', aan ? null : 'uit')
  meld()
}
export const opPalet = (f: () => void) => {
  document.addEventListener(GEBEURTENIS, f)
  minder.addEventListener('change', f)
}
