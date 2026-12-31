/** Een .ics-bestand voor een periode van hele dagen, leesbaar voor elke agenda. */
const plat = (d: Date) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
export const plusDagen = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

export function ics(titel: string, van: Date, tot: Date, link: string) {
  const veilig = (s: string) => s.replace(/([\\;,])/g, '\\$1')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nailique//Planner//NL',
    'BEGIN:VEVENT',
    `UID:${plat(van)}-${Math.random().toString(36).slice(2)}@nailique`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`,
    `DTSTART;VALUE=DATE:${plat(van)}`,
    `DTEND;VALUE=DATE:${plat(plusDagen(tot, 1))}`,
    `SUMMARY:${veilig(titel)}`,
    `URL:${link}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
}
