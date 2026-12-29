import { nl, type Teksten } from './nl'
import { fr } from './fr'
import { en } from './en'

export type { Teksten }

/** Frans zet een vaste spatie voor ; : ! ? en binnen guillemets. Zo belandt een vraagteken nooit alleen op een nieuwe regel. */
const vasteSpaties = <T>(v: T): T => (
  typeof v === 'string' ? v.replace(/ (?=[;:!?»])/g, '\u00a0').replace(/« /g, '«\u00a0')
    : Array.isArray(v) ? v.map(vasteSpaties)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, vasteSpaties(w)]))
        : v
) as T

export const TALEN = { nl, fr: vasteSpaties(fr), en } as const
export type Taal = keyof typeof TALEN
export const TAALCODES = Object.keys(TALEN) as Taal[]

/** Adres van elke pagina per taal. Nederlands staat op de hoofdroute. */
export const PADEN = {
  home: { nl: '', fr: 'fr', en: 'en' },
  atelier: { nl: 'atelier', fr: 'fr/atelier', en: 'en/atelier' },
  behandelingen: { nl: 'behandelingen', fr: 'fr/soins', en: 'en/treatments' },
  verzorging: { nl: 'verzorging', fr: 'fr/entretien', en: 'en/aftercare' },
  afspraak: { nl: 'afspraak', fr: 'fr/rendez-vous', en: 'en/book' },
  privacy: { nl: 'privacy', fr: 'fr/vie-privee', en: 'en/privacy' },
} as const satisfies Record<string, Record<Taal, string>>
export type Pagina = keyof typeof PADEN
export const PAGINAS = Object.keys(PADEN) as Pagina[]

export const url = (pagina: Pagina, taal: Taal) => {
  const p = PADEN[pagina][taal]
  return p ? `/${p}/` : '/'
}
export const vul = (tekst: string, waarden: Record<string, string | number>) => tekst.replace(/\{(\w+)\}/g, (_, k) => String(waarden[k] ?? ''))
