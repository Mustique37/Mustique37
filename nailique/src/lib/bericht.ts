import type { Teksten } from '../i18n'
import { REGELS, euro, inWoorden, totaal, type Keuze } from './keuze'

export interface Aanvraag {
  naam: string
  keuze: Keuze
  dag: number
  moment: number
  /** JJJJ-MM-DD of leeg */
  vanaf: string
  nu: number
  extra: string
  ontwerp?: { tekst: string; link: string }
}

export const datumTekst = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long' }).format(new Date(`${iso}T12:00`))

/** Maakt van de ingevulde zin een bericht dat je zo in Instagram kan plakken. */
export function maakBericht(a: Aanvraag, t: Teksten) {
  const { zin } = t.afspraak
  const wanneer = [
    a.dag ? t.afspraak.dagen[a.dag] : '',
    a.moment ? t.afspraak.momenten[a.moment] : '',
    a.vanaf ? `${zin.vanaf} ${datumTekst(a.vanaf, t.locale)}` : '',
  ].filter(Boolean)
  const prijs = totaal(a.keuze)
  // wie enkel voor de voeten komt, hoeft niet te melden dat er niets op de vingernagels zit
  const enkelVoeten = a.keuze.length > 0 && a.keuze.every((id) => REGELS[id].groep.waar === 'voeten')
  return [
    `${zin.begin} ${a.naam || '…'} ${zin.wil} ${a.keuze.length ? inWoorden(a.keuze, t.kaart) : zin.leeg}${zin.punt}`,
    [wanneer.length ? `${zin.liefst} ${wanneer.join(' ')}${zin.punt}` : '', a.nu || !enkelVoeten ? `${zin.nu} ${t.afspraak.toestand[a.nu]}${zin.punt}` : ''].filter(Boolean).join(' '),
    a.extra.trim(),
    a.ontwerp ? `${t.afspraak.ontwerp} ${a.ontwerp.tekst}.\n${a.ontwerp.link}` : '',
    prijs ? t.afspraak.prijs.replace('{prijs}', euro(prijs, t.locale)) : '',
  ].filter(Boolean).join('\n\n')
}
