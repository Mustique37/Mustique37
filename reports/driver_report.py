#!/usr/bin/env python3
"""Chauffeursstatistieken Intercargo x Krëfel -> PDF + mail-HTML + berichten per chauffeur.

Gebruik:
  python3 reports/driver_report.py <data.json> <uit.pdf> "<titel>" "<periode-tekst>" [let_op.txt]

let_op.txt is optioneel: één regel per opmerking van de dispatch, bovenaan het rapport en de mails.
Met versie 3 van driver_stats staan de pakjes apart: ze worden niet uitgepakt en tellen niet mee in dat percentage.

<data.json> is de uitvoer van de databasefunctie public.driver_stats(van, tot)
(Supabase-project van "Intercargo x Krefel"). Het script schrijft:
  <uit>.pdf            volledig rapport met bijlagen
  <uit>.html           bron van de PDF
  <uit>.mail.html      compacte versie voor de mail (tabellen + berichten, zonder bijlagen)
  <uit>.berichten.txt  bericht per chauffeur, klaar om via WhatsApp door te sturen
  <uit>.mail_berichten.txt  dezelfde berichten in platte tekst voor de tweede mail
  <uit>.xlsx           alle tabellen in Excel, één blad per onderdeel
  <uit>.sheet.csv      de tabellen onder elkaar, om als Google-spreadsheet op te laden
"""
import glob, html, json, os, re, subprocess, sys
import datetime as dt
from decimal import Decimal, ROUND_HALF_UP

def chrome():
    if os.path.exists('/opt/pw-browsers/chromium'):
        return '/opt/pw-browsers/chromium'
    c = sorted(glob.glob('/opt/pw-browsers/chromium-*/chrome-linux*/chrome'))
    return c[-1] if c else 'chromium'

e = lambda s: html.escape(str(s if s is not None else ''))
def pct(a, b): return (100.0 * a / b) if b else 0.0
def rond(v): return float(Decimal(repr(float(v))).quantize(Decimal('0.1'), ROUND_HALF_UP))
def fp(v): return f"{rond(v):.1f}".replace('.', ',') + '%'
def kort(t, n):
    """Knip op een heel woord, met een beletselteken als er tekst wegvalt."""
    t = (t or '').strip()
    return t if len(t) <= n else t[:n].rsplit(None, 1)[0].rstrip(' .,;:') + '…'
def nl(n): return f"{n:,}".replace(',', '.')
def clean(n):
    n = re.sub(r'^\s*\d+\.\s*', '', str(n or '')).strip()
    return re.sub(r'\s*\((zondag)\)\s*$', '', n, flags=re.I).strip() or '–'

CAT = {'klant': 'op vraag klant', 'buren': 'bij buren / klant afwezig', 'nvt': 'niet van toepassing', 'andere': 'andere reden'}

# Verbeterpunten per soort klacht (op titel + omschrijving). Volgorde = belang.
VERBETER = [
    (r'cash|20 euro|geld (aan|gegeven)|betaald aan de bezorger', 'Nooit geld aannemen van een klant. Extra werk loopt altijd via Krëfel of de dispatch.'),
    (r'\bdarm|aanvoerdarm|afvoerdarm|slang|\blek(t|ken|kage)?\b', 'Altijd de nieuwe darm plaatsen die bij het toestel zit en controleren op lekken voor je vertrekt.'),
    (r'niet (werd )?aangesloten|aansluit|stapel|tussenstuk|installatie|waterpas|stabiel|centrifug|transportbout',
     'Installatie volgens de checklist: waterpas zetten, transportbouten eruit, aansluiten en testen. Een bestelde installatie altijd uitvoeren; lukt het niet, eerst de dispatch bellen.'),
    (r'oude (koelkast|wasmachine|toestel|frigo|vaatwas)|oud toestel|recupel|niet meegenomen|op de stoep',
     'Oud toestel altijd meenemen als het op de leverbon staat en nooit op de stoep laten. Lukt het niet, de dispatch verwittigen.'),
    (r'arrogant|onbeleefd|onvriendelijk|onprofessioneel|gedrag|attitude|taalbarri',
     'Altijd beleefd en professioneel blijven, ook bij discussie. Bij een probleem niet discussiëren maar de dispatch bellen.'),
    (r'trap|verdieping|rugklacht|weigerde|weigert',
     'Leveren tot op de afgesproken plaats. Kan het echt niet, eerst foto\'s nemen en de dispatch bellen in plaats van zelf te weigeren.'),
    (r'vertraging|te laat|uur vertraging', 'Klant 30 minuten op voorhand bellen en elke vertraging melden.'),
    (r'open op straat|vrachtwagen open|laadruimte', 'Laadruimte altijd sluiten wanneer de wagen onbewaakt staat.'),
    (r'afmeld|administratieve|ten onrechte als voltooid|\bano\b|\btrm\b|expeditie|status van',
     "Stops correct afmelden in de app: enkel 'geleverd' als het toestel bij de klant blijft, anders een afwijking met de juiste code."),
    (r'schade|beschadig|kras|deuk|vloer|muur', 'Woning en toestel beschermen met dekens en hoekbeschermers, foto\'s voor en na, extra voorzichtig op trappen en aan deuren.'),
    (r'interventie|tweede afspraak|geen opmerking', 'Bij elke interventie op de afleverbon schrijven wat er gedaan is. Geen nieuwe afspraak beloven zonder de dispatch te bellen.'),
    (r'niet uitgepakt|verpakking|karton', 'Toestel uitpakken en de verpakking meenemen, tenzij de klant weigert; dan de reden noteren.'),
]
OPVOLGING = {
    200: 'Eerst naar de volgende klant, klant bellen, foto van het huis + screenshot van de oproep, later of als laatste terugkeren.',
    301: 'Klant 30 minuten op voorhand bellen en elke vertraging melden.',
    203: 'Annulatie door de klant zelf.', 202: 'Klant kon niet betalen.', 204: 'Geen meerderjarige aanwezig.',
    201: 'Basisinstallatie bij de klant niet in orde.', 300: 'Geen toestel op het platform: magazijn.',
    302: 'Fout van de dispatch: intern opvolgen.', 303: 'Beschadigd toestel: controleren bij het laden.',
    400: 'Beschadigd door de leverancier.', None: 'Geen code gekozen: altijd een afwijkingscode kiezen.',
}
def opvolging(code):
    if code in OPVOLGING: return OPVOLGING[code]
    if code and 100 <= code < 200: return 'Fout in de bestelling bij Krëfel.'
    if code and 304 <= code <= 310: return 'Logistiek probleem ter plaatse, niet door de ploeg.'
    return ''

AFK = r'(?:nr|art|artikelnr|bv|ca|vb|tel|str|dhr|mevr|mr|nl|fr|incl|excl|enz|o\.a|m\.a\.w|i\.p\.v)'

def eerste_zin(b):
    """Eerste volledige zin; niet knippen na een afkorting (artikelnr.) of binnen haakjes."""
    b = re.sub(r'\s+', ' ', b or '').strip()
    for m in re.finditer(r'[.!?](?=\s+[A-ZÀ-Ý0-9"“(])', b):
        kop = b[:m.end()]
        if re.search(r'\b' + AFK + r'\.$', kop, flags=re.I) or kop.count('(') > kop.count(')'):
            continue
        return kop
    return b

def verbeterpunt(k):
    titel = (k.get('titel') or '').lower()
    b = re.sub(r'[^.]*\bschade\b[^.]*\bniet tijdens het transport\b[^.]*\.', ' ', k.get('beschrijving') or '')
    kern = (titel + ' ' + eerste_zin(b)).lower()
    alles = (titel + ' ' + b).lower()
    # eerst wat in de kern van de klacht staat, dan wat verder in de tekst staat
    hits = [t for pat, t in VERBETER if re.search(pat, kern)]
    n = 3 if len(hits) >= 3 else 2          # 3 punten enkel als ze alle 3 in de kern van de klacht staan
    hits += [t for pat, t in VERBETER if re.search(pat, alles) and t not in hits]
    return ' '.join(hits[:n]) if hits else 'Bespreken met de ploeg; de dispatch volgt op.'

def zonder_nummer(t):
    """Voor de mail: geen tour- of ritnummers, het platform kan de mail anders verkeerd lezen."""
    return re.sub(r'\b(de |het )?(tour|tournee|rit|ritnummer)\s*(nr\.?\s*)?\d{4,6}\b', 'de rit', t or '', flags=re.I)

def klacht_kort(k):
    t = re.sub(r'^\s*klacht\s+kr[eë]fel\s*[—-]\s*', '', k.get('titel') or '', flags=re.I)
    first = eerste_zin(k.get('beschrijving') or '')
    return (first[:260] + ('…' if len(first) > 260 else '')) if first else t

def prepare(data):
    T, S = data['totaal'], data['stops']
    S['v3'] = data.get('versie', 2) >= 3          # pakjes apart, niet uitgepakt bij installatie apart
    for k in ('pakjes', 'geweigerd', 'nu_inst'): S.setdefault(k, 0)
    people = [p for p in (data.get('personen') or []) if (p['stops'] or p['rc'] or p['rb'] or p['klachten'] or p.get('schade'))]
    for p in people:
        p['naam'] = clean(p['naam'])
        for k in ('pakjes', 'geweigerd', 'nu_inst'): p.setdefault(k, 0)
        p.setdefault('rc_eigen', p['rc'])          # zonder de ritten die de dispatch zelf aanmaakte
        p['nu_echt'] = p['nu'] - p['nu_nvt']
        p['pct'] = pct(p['nu_echt'] - p['nu_inst'], p['afzet'])
        p.setdefault('nu_notitie', 0); p.setdefault('schade', 0); p.setdefault('afw_ch', 0)
        p['score'] = p['nu_echt'] + p['pend'] + p['auto'] + p['afw_ch'] + p['klachten'] + p['schade']
    nu_echt = S['nu'] - S['nu_nvt']
    avg = pct(nu_echt - S['nu_inst'], S['afzet'])
    kl = data.get('klachten') or []
    for k in kl:
        k['chauffeur'] = clean(k.get('chauffeur')) if k.get('chauffeur') else '–'
        k['bijrijder'] = clean(k.get('bijrijder')) if k.get('bijrijder') else '–'
        k['verbeter'] = verbeterpunt(k)
        k['kort'] = klacht_kort(k)
    for x in (data.get('niet_uitgepakt') or []):
        x['ploeg'] = ' & '.join(clean(n) for n in (x.get('ploeg') or '').split(' & ')) if x.get('ploeg') else '–'
    af = data.get('afwijkingen') or []
    for a in af:
        a['ploeg'] = ' & '.join(clean(n) for n in (a.get('ploeg') or '').split(' & ')) if a.get('ploeg') else '–'
        a['onvolledig'] = bool(a.get('afw_afwezig')) and (a.get('n_fotos') or 0) < 2
    for p in people:
        mine = [a for a in af if p['naam'] in a['ploeg'].split(' & ')]
        p['afw_onvolledig'] = sum(1 for a in mine if a['onvolledig'])
        p['afw_afwezig'] = sum(1 for a in mine if a.get('afw_afwezig'))
        p['afw_pf'] = sum(1 for a in mine if a.get('code') == 300)
        p['laat_notitie'] = sum(1 for a in mine if a.get('afw_afwezig') and re.search(r'chauffeur (was )?(niet op tijd|te laat)', a.get('notitie') or '', re.I))
        p['score'] += p['afw_onvolledig']
    for a in (data.get('auto_ritten') or []):
        a['chauffeur'] = clean(a.get('chauffeur')); a['bijrijder'] = clean(a.get('bijrijder')) if a.get('bijrijder') else '–'
    for x in (data.get('pending_ritten') or []):
        x['ploeg'] = ' & '.join(clean(n) for n in (x.get('ploeg') or '').split(' & ')) if x.get('ploeg') else '–'
    return T, S, people, nu_echt, avg, kl, af

def mv(n, een, meer):
    return f"{n} {een if n == 1 else meer}"

def rit(x):
    """Ritnummer; een pakjesrit heeft er geen."""
    return x.get('ride_number') or ('pakjes' if x.get('pakje') or x.get('ride_type') == 'enkelman' else '')

def soort(a):
    return {'click_collect': 'C&C', 'enkelman': 'pakjes'}.get(a['ride_type'], 'IC')

def nu_tekst(p, v3):
    if v3 and p['nu_inst'] and p['nu_inst'] == p['nu_echt']: return f"{p['nu_echt']} bij inst."
    if v3 and not p['afzet']: return '–'
    if v3 and p['nu_inst']: return f"{p['nu_echt'] - p['nu_inst']} · {fp(p['pct'])} + {p['nu_inst']} bij inst."
    return f"{p['nu_echt']} · {fp(p['pct'])}"

PAKJES_KOP = ['Dag', 'Chauffeur', 'Firma', 'Stops', 'Geleverd', 'Geweigerd', 'Niet geleverd', 'waarvan niet op platform', 'waarvan klant afwezig', 'Niet afgewerkt in app', 'Rit zelf afgesloten']
def pakjes_rijen(data):
    """Een regel per pakjesrit plus een totaal."""
    pr = data.get('pakjes_ritten') or []
    if not pr: return []
    som = lambda k: sum(x[k] for x in pr)
    rows = [[x['dag'], clean(x['chauffeur']), x.get('firma') or '', x['stops'], x['geleverd'], x['geweigerd'], x['afw'], x['niet_op_platform'], x['afwezig'], x['pend'],
             'nee' if x['auto_dicht'] else 'ja'] for x in pr]
    rows.append(['Totaal', f'{len(pr)} ritten', '', som('stops'), som('geleverd'), som('geweigerd'), som('afw'), som('niet_op_platform'), som('afwezig'), som('pend'),
                 f"{sum(1 for x in pr if not x['auto_dicht'])} van {len(pr)}"])
    return rows

def cls_nu(p, avg):
    if p['pct'] >= max(avg * 1.5, 1): return 'bad'
    if p['pct'] > avg: return 'warn'
    return ''

def messages(people, avg, period, kl, v3=False):
    out = []
    for p in sorted([p for p in people if p['stops'] or p['rc']], key=lambda p: p['naam'].lower()):
        lines = [f"*{p['naam']}* – {period}",
                 f"Ritten: {p['rc']} als chauffeur, {p['rb']} als bijrijder" + (f", waarvan {p['cc']} Click & Collect" if p['cc'] else '')]
        if p['stops']:
            gewoon = p['inst'] + p['afzet']
            delen = [mv(p['inst'], 'installatie', 'installaties'), mv(p['afzet'], 'afzet', 'afzetten')]
            if not p['pakjes']:
                lines.append(f"Stops: {p['stops']}, waarvan {delen[0]} en {delen[1]}")
            elif gewoon:
                lines.append(f"Stops: {p['stops']}, waarvan {delen[0]}, {delen[1]} en {mv(p['pakjes'], 'pakje', 'pakjes')}")
            else:
                lines.append(f"Stops: {mv(p['pakjes'], 'pakje', 'pakjes')}")
            if not v3:
                lines.append(f"Niet uitgepakt: {p['nu_echt']} keer, {fp(p['pct'])} van je afzetten. Gemiddelde van iedereen: {fp(avg)}")
            elif gewoon:
                bij = f", waarvan {p['nu_inst']} bij een installatie" if p['nu_inst'] and p['nu_echt'] > p['nu_inst'] else ' bij een installatie' if p['nu_inst'] else ''
                lines.append(f"Niet uitgepakt: {p['nu_echt']} keer{bij}" + (f". Dat is {fp(p['pct'])} van je afzetten, het gemiddelde is {fp(avg)}" if p['afzet'] and p['nu_echt'] > p['nu_inst'] else ''))
            if p['nu_notitie']:
                lines.append(f"{p['nu_notitie']} keer stond het enkel in de notitie, het vinkje stond op uitgepakt")
            lines.append(f"Stops niet afgewerkt in de app: {p['pend']}")
        if p['rc_eigen']:
            lines.append(f"Ritten niet zelf afgesloten: {p['auto']} van {p['rc_eigen']}")
        if p['geweigerd']:
            lines.append(f"Op geweigerd gezet: {p['geweigerd']}")
        if p['afw']:
            waarvan = [f"{p['afw_afwezig']} keer klant afwezig"] if p.get('afw_afwezig') else []
            if v3 and p['afw_pf']: waarvan.append(f"{p['afw_pf']} keer niet op ons platform")
            lines.append(f"Niet geleverd (afwijking): {p['afw']}" + (f", waarvan {' en '.join(waarvan)}" if waarvan else ''))
        if p['afw_ch']:
            lines.append(f"Te laat aangekomen, klant afwezig: {p['afw_ch']}")
        lines.append(f"Klachten: {p['klachten']}" + (f", schadedossiers: {p['schade']}" if p['schade'] else ''))
        if p['n_rating']:
            lines.append(f"Klantscore: {str(p['rating']).replace('.', ',')}/5 uit {mv(p['n_rating'], 'beoordeling', 'beoordelingen')}")
        tips = []
        if p['afzet'] and p['pct'] > avg and p['nu_echt'] >= 2:
            tips.append("Pak elk toestel uit bij de klant en neem de verpakking mee. Alleen als de klant het echt weigert, laat je het verpakt"
                        + (" en noteer je waarom." if p['nu_echt'] > p['nu_notitie'] else "."))
        if p['nu_notitie']:
            tips.append("Laat je een toestel verpakt, duid dan ook 'niet uitgepakt' aan in de app en schrijf de reden erbij.")
        if p['pend']:
            tips.append("Werk elk pakje af in de app, met een foto. Anders weet niemand dat het geleverd is." if p['pakjes'] and p['pakjes'] == p['stops']
                        else "Werk elke stop af in de app: foto's, uitpakken en handtekening.")
        if p['auto']:
            tips.append("Sluit je rit zelf af in de app na je laatste stop. Anders sluit het systeem hem automatisch en kloppen je uren niet.")
        if p['geweigerd']:
            tips.append("Zet een pakje alleen op geweigerd als de klant het echt weigert. Neem dan een foto en schrijf de reden erbij.")
        if p['afw_ch'] or p['laat_notitie']:
            tips.append("Bel de klant 30 minuten op voorhand en meld elke vertraging aan de dispatch.")
        if p.get('afw_afwezig'):
            tips.append("Klant afwezig: rij eerst door naar de volgende klant en bel de klant. Neem een foto van het huis en een screenshot van je oproep, en spreek af om later vandaag of als laatste terug te komen. Wij willen bijna alles geleverd krijgen."
                        + (f" {p['afw_onvolledig']} keer was dat bewijs niet volledig." if p.get('afw_onvolledig') else ''))
        for k in kl:
            if k.get('rit_in_periode') and p['naam'] in (k['chauffeur'], k['bijrijder']):
                tips.append(f"Klacht van {k['ritdag']}: {k['verbeter']}")
        slot = ''
        if not tips:
            slot = "Goed gewerkt, ga zo door! 👍" if p['rc_eigen'] or not p['rc'] else mv(p['rc'], 'rit', 'ritten') + ' ingevoerd door de dispatch.'
        lines += ['⚠️ ' + t for t in tips] + ([slot] if slot else [])
        out.append('\n'.join(lines))
    return out

def build(data, title, period, let_op=()):
    T, S, people, nu_echt, avg, kl, af = prepare(data)
    v3, pakjes = S['v3'], pakjes_rijen(data)
    kl_in = [k for k in kl if k.get('rit_in_periode')]
    kl_old = [k for k in kl if not k.get('rit_in_periode')]

    def tile(v, l, sub=''):
        return f'<div class="tile"><div class="v">{v}</div><div class="l">{e(l)}</div><div class="s">{e(sub)}</div></div>'
    tiles = ''.join([
        tile(nl(T['ritten']), 'ritten', f"{T['ic'] - max(len(pakjes) - 1, 0)} thuislevering · " + (f"{len(pakjes) - 1} pakjes · " if pakjes else '') + f"{T['cc']} Click & Collect"),
        tile(nl(S['stops']), 'stops', f"{nl(S['inst'])} installaties · {nl(S['afzet'])} afzetten" + (f" · {nl(S['pakjes'])} pakjes" if S['pakjes'] else '')),
        tile(fp(avg), 'niet uitgepakt', (f"{nu_echt - S['nu_inst']} van {nl(S['afzet'])} afzetten · {S['nu_inst']} bij een installatie" if v3
                                         else f"{nu_echt} van {nl(S['afzet'])} afzetten · {S.get('nu_notitie', 0)} enkel in notitie")),
        tile(f"{T['auto']}", 'ritten niet correct afgesloten', f"van {T['eigen']} eigen ritten · door het systeem gesloten"),
        tile(f"{S['pend']}", 'stops niet afgewerkt in app', 'op afgesloten ritten'),
        tile(f"{len(kl_in)}", 'klachten over deze periode', f"{len(kl_old)} binnengekomen over oudere ritten"),
        tile(f"{S['afw']}", 'niet geleverd (afwijking)', f"{S.get('afw_afwezig', 0)} keer klant afwezig · {sum(1 for a in af if a['onvolledig'])} zonder volledig bewijs"),
    ])

    # 1. voorvallen per persoon
    vv = sorted([p for p in people if p['score']], key=lambda p: (-p['score'], -p['nu_echt']))
    r_vv = ''.join(
        f"<tr class='{'bad' if p['score'] >= 15 else 'warn' if p['score'] >= 8 else ''}'><td>{e(p['naam'])}</td><td>{e(p.get('firma') or '')}</td><td>{p['rc']} / {p['rb']}</td>"
        f"<td>{p['nu_echt']}</td><td>{p['nu_notitie'] or ''}</td><td>{p['pend'] or ''}</td><td>{p['auto'] or ''}</td><td>{p['afw_ch'] or ''}</td><td>{p['afw_onvolledig'] or ''}</td>"
        f"<td>{p['klachten'] or ''}</td><td>{p['schade'] or ''}</td><td><b>{p['score']}</b></td></tr>" for p in vv)

    # 2. ranglijst niet uitgepakt
    rk = sorted([p for p in people if p['afzet'] >= 5 or (v3 and p['nu_echt'])], key=lambda p: (-p['nu_echt'], -p['pct']))
    r1 = ''.join(f"<tr class='{cls_nu(p, avg)}'><td>{e(p['naam'])}</td><td>{p['afzet']}</td><td><b>{p['nu_echt']}</b></td>" + (f"<td>{p['nu_inst'] or ''}</td>" if v3 else '') + f"<td><b>{fp(p['pct']) if p['afzet'] else '–'}</b></td>"
                 f"<td>{p['nu_notitie'] or ''}</td><td>{p['nu_klant']}</td><td>{p['nu_buren']}</td><td>{p['nu_andere']}</td></tr>" for p in rk)

    # 3. overzicht per persoon
    ov = sorted(people, key=lambda p: (-p['stops'], -(p['rc'] + p['rb'])))
    r2 = ''.join(
        f"<tr><td>{e(p['naam'])}</td><td>{p['rc']} / {p['rb']}</td><td>{p['stops']}</td><td>{p['inst']}</td><td>{p['afzet']}</td>" + (f"<td>{p['pakjes'] or ''}</td>" if pakjes else '') +
        f"<td class='{cls_nu(p, avg)}'>{nu_tekst(p, v3)}</td><td>{p['afw']}</td>"
        f"<td>{(str(p['rating']).replace('.', ',') + ' (' + str(p['n_rating']) + ')') if p['n_rating'] else '–'}</td></tr>"
        for p in ov)

    # 4. niet correct afgesloten per chauffeur
    ac = sorted([p for p in people if p['rc_eigen']], key=lambda p: (-p['auto'], -pct(p['auto'], p['rc_eigen'])))
    r_ac = ''.join(f"<tr class='{'bad' if pct(p['auto'], p['rc_eigen']) >= 50 and p['auto'] >= 2 else 'warn' if p['auto'] else ''}'><td>{e(p['naam'])}</td><td>{p['rc_eigen']}</td><td><b>{p['auto']}</b></td><td>{fp(pct(p['auto'], p['rc_eigen']))}</td><td>{p['auto_begonnen'] or ''}</td></tr>"
                   for p in ac if p['auto']) or "<tr><td colspan='5'>Iedereen sloot zijn ritten zelf af</td></tr>"

    # 5. stops niet afgewerkt
    r4 = ''.join(f"<tr><td>{e(x['dag'])}</td><td>{e(rit(x))}</td><td>{e(x['ploeg'])}</td><td><b>{x['pending']}</b></td></tr>" for x in (data.get('pending_ritten') or [])) or "<tr><td colspan='4'>Geen</td></tr>"

    # 6. afwijkingen
    import collections as _c
    per_code = _c.Counter((a.get('code'), a.get('omschrijving') or 'geen code gekozen') for a in af)
    r_codes = ''.join(f"<tr class='{'warn' if code in (200, 301) or code is None else ''}'><td>{code or '–'}</td><td>{e(oms)}</td><td><b>{n}</b></td><td>{e(opvolging(code))}</td></tr>"
                      for (code, oms), n in sorted(per_code.items(), key=lambda kv: -kv[1])) or "<tr><td colspan='4'>Geen afwijkingen</td></tr>"
    pa = sorted([p for p in people if p['afw']], key=lambda p: (-p['afw'], -p.get('afw_afwezig', 0)))
    r_pa = ''.join(f"<tr class='{'bad' if p['afw_onvolledig'] >= 3 else 'warn' if p['afw_onvolledig'] else ''}'><td>{e(p['naam'])}</td><td>{p['stops']}</td><td><b>{p['afw']}</b></td><td>{fp(pct(p['afw'], p['stops']))}</td><td>{p.get('afw_afwezig', 0) or ''}</td><td>{p['afw_onvolledig'] or ''}</td>" + (f"<td>{p['afw_pf'] or ''}</td>" if v3 else '') + "</tr>" for p in pa) or "<tr><td colspan='7'>Geen</td></tr>"
    rd = ''.join(f"<tr class='{'warn' if a['onvolledig'] else ''}'><td>{e(a['dag'])}</td><td>{e(rit(a))}</td><td>{e(a['customer_name'])} <span class='small'>{e(a['city'])}</span></td><td>{e(a['ploeg'])}</td>"
                 f"<td>{a.get('code') or '–'} {e(a.get('omschrijving') or 'geen code')}</td><td>{('<b>' + str(a.get('n_fotos') or 0) + '</b>') if a['onvolledig'] else (a.get('n_fotos') or 0)}</td><td>{e(kort(a.get('notitie'), 160))}</td></tr>" for a in af) or "<tr><td colspan='7'>Geen</td></tr>"

    # 7. klachten
    def krow(k):
        return (f"<tr class='{'bad' if k['rit_in_periode'] else ''}'><td>{e(k['ontvangen'])}</td><td>{e(k['ritdag'] or '–')}</td><td>{e(k['type'])}</td>"
                f"<td>{e(k['chauffeur'])}<br>{e(k['bijrijder'])}</td><td>{e(k['kort'])}</td><td>{e(k['verbeter'])}</td><td>{e(k['status'])}</td></tr>")
    r5 = ''.join(krow(k) for k in kl_in + kl_old) or "<tr><td colspan='7'>Geen klachten</td></tr>"

    # 7. weken
    wk = data.get('weken') or []
    pv, pt = dt.date.fromisoformat(str(data['van'])), dt.date.fromisoformat(str(data['tot']))
    def wlabel(w):
        d0 = max(dt.date.fromisoformat(w), pv); d1 = min(dt.date.fromisoformat(w) + dt.timedelta(days=6), pt)
        return f"{d0:%d/%m} – {d1:%d/%m}"
    r6 = ''.join(f"<tr><td>{wlabel(w['wk'])}</td><td>{w['ritten']}</td><td>{w['stops']}</td><td>{w['afzet']}</td>" + (f"<td>{w.get('pakjes') or ''}</td>" if pakjes else '') + f"<td>{w['nu']}</td>" + (f"<td>{w['nu_inst'] or ''}</td>" if v3 else '') + f"<td>{fp(pct(w['nu'] - w.get('nu_inst', 0), w['afzet']))}</td><td>{w.get('auto', 0)}</td></tr>" for w in wk)

    # bijlagen
    rl = ''.join(f"<tr class='{'muted' if x['cat']=='nvt' else 'warn' if x.get('bron')=='notitie' else ''}'><td>{e(x['dag'])}</td><td>{e(x['ride_number'])}</td><td>{e(x['customer_name'])}<br><span class='small'>{e(x['city'])}</span></td>"
                 f"<td>{e(x['ploeg'])}</td><td>{e(CAT.get(x['cat'], x['cat']))}{'<br><b>vinkje fout</b>' if x.get('bron')=='notitie' else ''}</td><td>{e(kort(x['reden'], 180) or '(geen reden)')}</td></tr>"
                 for x in (data.get('niet_uitgepakt') or []))
    ra = ''.join(f"<tr><td>{e(a['dag'])}</td><td>{e(a['ride_number'] or '–')}</td><td>{soort(a)}</td><td>{e(a['chauffeur'])}</td><td>{e(a['bijrijder'])}</td><td>{e(a['hoe'])}{' · afsluiten gestart' if a.get('begonnen') else ''}</td></tr>"
                 for a in (data.get('auto_ritten') or [])) or "<tr><td colspan='6'>Geen</td></tr>"

    msgs = messages(people, avg, period, kl, v3)
    r_let = ''.join(f'<li>{e(r)}</li>' for r in let_op)
    r_let = f'<div class="letop"><b>Let op, van de dispatch</b><ul>{r_let}</ul></div>' if let_op else ''
    r_pk = ''.join('<tr>' + ''.join((f'<td><b>{e(c)}</b></td>' if i == len(pakjes) - 1 else f'<td>{e(c if c != 0 else "")}</td>') for c in r) + '</tr>' for i, r in enumerate(pakjes))
    def mfmt(m):
        first, _, rest = m.partition('\n')
        return '<b>' + e(first.replace('*', '')) + '</b><br>' + e(rest).replace(chr(10), '<br>')
    mhtml = ''.join(f"<div class='msg'>{mfmt(m)}</div>" for m in msgs)

    css = """
@page { size:A4; margin:13mm 12mm 15mm 12mm;
 @bottom-left { content:"Intercargo · Chauffeursstatistieken"; font:7pt 'Liberation Sans',Arial,sans-serif; color:#6b7280; }
 @bottom-right { content:"Pagina " counter(page) " / " counter(pages); font:7pt 'Liberation Sans',Arial,sans-serif; color:#6b7280; } }
*{box-sizing:border-box} body{font:8.6pt/1.4 'Liberation Sans','DejaVu Sans',Arial,sans-serif;color:#111827;margin:0}
.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #0f2a4a;padding-bottom:2.5mm;margin-bottom:4mm}
.brand{font-weight:700;font-size:11pt;color:#0f2a4a;letter-spacing:.5px} .meta{font-size:8pt;color:#374151;text-align:right}
h1{font-size:17pt;color:#0f2a4a;margin:0 0 1mm} .sub{color:#374151;font-size:9.5pt;margin-bottom:4mm}
h2{font-size:11.5pt;color:#0f2a4a;margin:6mm 0 2mm;padding-bottom:1mm;border-bottom:1.5px solid #dbe3ee;break-after:avoid}
p{margin:0 0 2mm} .note{font-size:7.8pt;color:#4b5563} .small{font-size:7pt;color:#6b7280}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:2.2mm;margin-bottom:2mm}
.tile{border:1px solid #dbe3ee;border-radius:2mm;padding:2.2mm 2.8mm;background:#f8fafc}
.tile .v{font-size:14pt;font-weight:700;color:#0f2a4a} .tile .l{font-weight:600;font-size:8.2pt} .tile .s{font-size:7.2pt;color:#6b7280}
thead{display:table-header-group} table{width:100%;border-collapse:collapse;font-size:7.9pt;margin:1mm 0 2mm}
th{background:#0f2a4a;color:#fff;text-align:left;padding:1.3mm 1.6mm;font-weight:600;font-size:7.5pt}
td{border-bottom:1px solid #e5e7eb;padding:1.1mm 1.6mm;vertical-align:top} tr{break-inside:avoid}
tr.bad td, td.bad{background:#fde8e8} tr.warn td, td.warn{background:#fff6e0} tr.muted td{color:#6b7280}
.pb{break-before:page}
table.dense{font-size:7pt;table-layout:fixed} table.dense td{padding:.6mm 1.2mm;word-wrap:break-word} table.dense th{padding:.9mm 1.2mm;font-size:7pt}
.letop{border:1px solid #e9c46a;border-left:3px solid #d97706;background:#fffaf0;border-radius:1.5mm;padding:2mm 3mm;margin:2mm 0 3mm} .letop ul{margin:1mm 0 0;padding-left:4.5mm} .letop li{margin:0 0 .8mm}
.msgs{columns:2;column-gap:4mm} .msg{break-inside:avoid;border:1px solid #d1d5db;border-left:3px solid #0f2a4a;border-radius:1.5mm;padding:2mm 2.5mm;margin:0 0 3mm;font-size:8pt;background:#fafafa}
"""
    body = f"""
<div class="top"><div class="brand">INTERCARGO</div><div class="meta">{e(period)}</div></div>
<h1>{e(title)}</h1>
<div class="sub">Bron: onze app. Ritten, stops, vinkjes en notities bij het uitpakken, afwijkingen, afsluiten van ritten en klacht- en schadedossiers.</div>
<div class="tiles">{tiles}</div>
{r_let}<p class="note">Een stop telt bij beide ploegleden: chauffeur en bijrijder. “Niet uitgepakt” telt het vinkje “niet uitgepakt” én de stops waar de notitie zegt dat het toestel verpakt bleef ({'“met verpakking”, “klant wil niet open”, “zelf uitpakken”' if v3 else '“met verpakking”, “niet uitverpakt”'}), ook als het vinkje op uitgepakt stond. Uitzondering: stops waar uitpakken niet van toepassing was. Het percentage is berekend op de afzetten zonder installatie. {'Niet uitgepakt bij een installatie telt als voorval, maar niet in het percentage. Pakjes worden niet uitgepakt en staan apart. Een stop die na een afwijking toch geleverd werd, telt als geleverd. ' if v3 else ''}Een afwijking betekent: niet geleverd. Wij willen (bijna) alles geleverd krijgen. Afwijkingen zoals buitenlift nodig of trap te smal liggen niet aan de chauffeur en tellen niet mee in de voorvallen. Wel mee: te laat aangekomen (code 301) en klant afwezig zonder volledig bewijs, dat wil zeggen minder dan 2 foto's: het huis en een screenshot van de oproep.</p>

<h2>1. Voorvallen per persoon</h2>
<table><tr><th>Naam</th><th>Firma</th><th>Ritten chauf. / bijr.</th><th>Niet uitgepakt</th><th>waarvan vinkje fout</th><th>Stops niet in app</th><th>Rit niet afgesloten</th><th>Te laat (301)</th><th>Afwezig, bewijs onvolledig</th><th>Klachten</th><th>Schade</th><th>Totaal</th></tr>{r_vv}</table>
<p class="note">Totaal = niet uitgepakt + stops niet afgewerkt in de app + ritten niet zelf afgesloten (enkel als chauffeur) + te laat + klant afwezig zonder volledig bewijs + klachten + schadedossiers over ritten in deze periode. Rood = 15 of meer, oranje = 8 of meer.</p>

<h2>2. Wie heeft het vaakst niet uitgepakt?</h2>
<table><tr><th>Naam</th><th>Afzetten</th><th>Niet uitgepakt</th>{'<th>waarvan bij installatie</th>' if v3 else ''}<th>% van afzetten</th><th>Vinkje fout</th><th>Op vraag klant</th><th>Buren / afwezig</th><th>Andere reden</th></tr>{r1}</table>
<p class="note">Rood = minstens anderhalve keer het gemiddelde van {fp(avg)}. Oranje = boven het gemiddelde. “Vinkje fout” = de notitie zegt dat het toestel verpakt bleef, maar in de app stond uitgepakt. De redenen per stop staan in bijlage A.</p>

<h2>3. Installaties en afzetten per persoon</h2>
<table><tr><th>Naam</th><th>Ritten chauf. / bijr.</th><th>Stops</th><th>Install.</th><th>Afzetten</th>{'<th>Pakjes</th>' if pakjes else ''}<th>Niet uitgepakt</th><th>Afwijkingen (info)</th><th>Klantscore</th></tr>{r2}</table>
<p class="note">Afwijkingen staan er ter info: die liggen meestal niet aan de ploeg.</p>

<h2>4. Ritten niet correct afgesloten</h2>
<table><tr><th>Chauffeur</th><th>Ritten als chauffeur</th><th>Niet zelf afgesloten</th><th>%</th><th>Afsluiten gestart, niet afgerond</th></tr>{r_ac}</table>
<p class="note">De chauffeur sloot de rit niet af in de app: het systeem sloot hem om 20:00 (C&amp;C om 16:30) of 10 minuten na de laatste foto, of de dispatch moest de eindtijd achteraf rechtzetten. Ritten die de dispatch zelf aanmaakte, tellen niet mee. De lijst staat in bijlage B.</p>

<h2>5. Stops niet afgewerkt in de app</h2>
<table><tr><th>Dag</th><th>Rit</th><th>Ploeg</th><th>Stops open</th></tr>{r4}</table>
<p class="note">Stops die nog op “wachtend” stonden toen de rit afgesloten werd. Ritten die de dispatch zelf aanmaakte, tellen niet mee.</p>

<h2>6. Afwijkingen: niet geleverd</h2>
<table><tr><th>Code</th><th>Afwijking</th><th>Aantal</th><th>Opvolging</th></tr>{r_codes}</table>
<table><tr><th>Naam</th><th>Stops</th><th>Niet geleverd</th><th>%</th><th>Klant afwezig</th><th>Bewijs onvolledig</th>{'<th>Niet op platform</th>' if v3 else ''}</tr>{r_pa}</table>
<p class="note">Elke afwijking is een stop die niet geleverd werd. Klant afwezig: rij eerst naar de volgende klant, bel de klant, neem een foto van het huis en een screenshot van de oproep, en spreek af om later die dag of als laatste terug te komen. “Bewijs onvolledig” = minder dan 2 foto's bij een klant afwezig. Alle afwijkingen staan in bijlage C.</p>

<h2>7. Klachten en schade, met verbeterpunt</h2>
<table><tr><th>Binnen</th><th>Ritdag</th><th>Soort</th><th>Ploeg</th><th>Klacht</th><th>Wat we verbeteren</th><th>Status</th></tr>{r5}</table>
<p class="note">Rood = klacht over een rit in deze periode. De andere klachten kwamen in deze periode binnen maar gaan over oudere ritten.</p>

{('<h2>8. Per week</h2><table><tr><th>Week (zo – za)</th><th>Ritten</th><th>Stops</th><th>Afzetten</th>' + ('<th>Pakjes</th>' if pakjes else '') + '<th>Niet uitgepakt</th>' + ('<th>waarvan bij installatie</th>' if v3 else '') + '<th>% van afzetten</th><th>Ritten niet afgesloten</th></tr>' + r6 + '</table>' + ('<p class="note">De eerdere weken zijn herrekend met dezelfde regels als hierboven. Daardoor wijken ze iets af van de weekmails.</p>' if v3 else '')) if len(wk) > 1 else ''}
{(f'<h2>{9 if len(wk) > 1 else 8}. Pakjes</h2><table><tr>' + ''.join(f'<th>{h}</th>' for h in PAKJES_KOP) + '</tr>' + r_pk + '</table><p class="note">Per pakjesrit. Pakjes die niet geleverd of niet afgewerkt zijn en ritten die niet zelf afgesloten zijn, tellen ook mee in de tabellen hierboven.</p>') if pakjes else ''}

<h2 class="pb">Bijlage A – Alle stops niet uitgepakt</h2>
<table class="dense"><colgroup><col style="width:6%"><col style="width:8%"><col style="width:20%"><col style="width:20%"><col style="width:9%"><col style="width:37%"></colgroup><tr><th>Dag</th><th>Rit</th><th>Klant</th><th>Ploeg</th><th>Soort</th><th>Reden of notitie van de ploeg</th></tr>{rl}</table>

<h2 class="pb">Bijlage B – Ritten niet correct afgesloten</h2>
<table class="dense"><colgroup><col style="width:6%"><col style="width:8%"><col style="width:6%"><col style="width:17%"><col style="width:17%"><col style="width:46%"></colgroup><tr><th>Dag</th><th>Rit</th><th>Soort</th><th>Chauffeur</th><th>Bijrijder</th><th>Hoe afgesloten</th></tr>{ra}</table>

<h2 class="pb">Bijlage C – Afwijkingen: niet geleverd</h2>
<p class="note">Oranje = klant afwezig met minder dan 2 foto's (foto van het huis + screenshot van de oproep ontbreekt).</p>
<table class="dense"><colgroup><col style="width:6%"><col style="width:7%"><col style="width:17%"><col style="width:17%"><col style="width:21%"><col style="width:7%"><col style="width:25%"></colgroup><tr><th>Dag</th><th>Rit</th><th>Klant</th><th>Ploeg</th><th>Afwijking</th><th>Foto's</th><th>Notitie</th></tr>{rd}</table>

<h2 class="pb">Bijlage D – Berichten per chauffeur</h2>
<p class="note">Klaar om door te sturen via WhatsApp.</p>
<div class="msgs">{mhtml}</div>
"""
    body = re.sub(r'(<table[^>]*>(?:<colgroup>.*?</colgroup>)?)(<tr><th>.*?</tr>)', r'\1<thead>\2</thead>', body)
    page = f"<!doctype html><html lang='nl'><head><meta charset='utf-8'><title>{e(title)}</title><style>{css}</style></head><body>{body}</body></html>"
    return page, msgs, mail_html(title, period, T, S, people, nu_echt, avg, kl_in, kl_old, vv, rk, ac, msgs, af, pakjes, let_op)

def mail_html(title, period, T, S, people, nu_echt, avg, kl_in, kl_old, vv, rk, ac, msgs, af, pakjes=(), let_op=()):
    """Compacte HTML voor de mail: inline stijlen, geen bijlagen."""
    v3 = S['v3']
    BAD, WARN = ' bgcolor="#fde8e8"', ' bgcolor="#fff6e0"'
    def table(head, rows):
        return ('<table border="1" cellpadding="4" cellspacing="0" width="100%" style="border-collapse:collapse;border-color:#d1d5db;font-size:12px;margin:4px 0 12px">'
                + '\n<tr bgcolor="#0f2a4a" style="color:#fff">' + ''.join(f'<th align="left"><font color="#ffffff">{e(h)}</font></th>' for h in head) + '</tr>\n' + '\n'.join(rows) + '\n</table>')
    def row(cells, hl=''):
        return f'<tr{hl}>' + ''.join(f'<td>{c}</td>' for c in cells) + '</tr>'
    H2 = 'style="font-size:15px;color:#0f2a4a;margin:16px 0 4px"'
    out = [f'<div style="font-family:Arial,sans-serif;color:#111827;max-width:900px">',
           f'<h1 style="font-size:19px;color:#0f2a4a;margin:0">{e(title)}</h1><div style="color:#374151;margin-bottom:6px">{e(period)}</div>',
           '<p style="font-size:12px;margin:0 0 10px">Overzicht per chauffeur en bijrijder uit onze app: niet uitgepakt (vinkje én notities), stops niet afgewerkt, ritten niet zelf afgesloten, afwijkingen (niet geleverd) en klachten. Elke zaterdag om 20:00 volgt het overzicht van de voorbije week.</p>',
           ('<table border="1" cellpadding="8" cellspacing="0" width="100%" style="border-collapse:collapse;border-color:#e9c46a;font-size:12px;margin:4px 0 12px">\n<tr bgcolor="#fffaf0"><td><b>Let op, van de dispatch</b><br>'
            + '<br>\n'.join('• ' + e(r) for r in let_op) + '</td></tr>\n</table>') if let_op else '',
           table(['Ritten', 'Stops', 'Installaties', 'Afzetten'] + (['Pakjes'] if pakjes else []) + ['Niet uitgepakt', 'Vinkje fout', 'Niet geleverd', 'Niet afgesloten', 'Stops niet in app', 'Klachten'],
                 [row([T['ritten'], S['stops'], S['inst'], S['afzet']] + ([S['pakjes']] if pakjes else []) + [(f"{nu_echt - S['nu_inst']} ({fp(avg)}) + {S['nu_inst']} bij installatie" if v3 else f"{nu_echt} ({fp(avg)})"), S.get('nu_notitie', 0), S['afw'], T['auto'], S['pend'],
                       f"{len(kl_in)} + {len(kl_old)} ouder"])]),
           f'<h2 {H2}>1. Voorvallen per persoon</h2>',
           table(['Naam', 'Niet uitgepakt', 'Vinkje fout', 'Stops niet in app', 'Rit niet afgesloten', 'Te laat', 'Afwezig, bewijs onvolledig', 'Klachten', 'Schade', 'Totaal'],
                 [row([e(p['naam']), p['nu_echt'], p['nu_notitie'] or '', p['pend'] or '', p['auto'] or '', p['afw_ch'] or '', p['afw_onvolledig'] or '', p['klachten'] or '', p['schade'] or '', f"<b>{p['score']}</b>"],
                      BAD if p['score'] >= 15 else WARN if p['score'] >= 8 else '') for p in vv]),
           '<p style="font-size:11px;color:#4b5563">Totaal = niet uitgepakt + stops niet in de app + ritten niet zelf afgesloten (als chauffeur) + te laat + klant afwezig zonder volledig bewijs + klachten + schade. Afwijkingen zoals buitenlift of trap te smal tellen niet mee. Rood = 15 of meer, oranje = 8 of meer.</p>',
           f'<h2 {H2}>2. Wie heeft het vaakst niet uitgepakt?</h2>',
           table(['Naam', 'Afzetten', 'Niet uitgepakt'] + (['Waarvan bij installatie'] if v3 else []) + ['%', 'Op vraag klant', 'Andere reden'],
                 [row([e(p['naam']), p['afzet'], f"<b>{p['nu_echt']}</b>"] + ([p['nu_inst'] or ''] if v3 else []) + [f"<b>{fp(p['pct']) if p['afzet'] else '–'}</b>", p['nu_klant'], p['nu_andere'] + p['nu_buren']],
                      BAD if cls_nu(p, avg) == 'bad' else WARN if cls_nu(p, avg) == 'warn' else '') for p in rk if p['nu_echt']]),
           f'<p style="font-size:11px;color:#4b5563">Gemiddelde: {fp(avg)} van de afzetten. ' + (f"Dat is {nu_echt - S['nu_inst']} van de {S['afzet']}. Niet uitgepakt bij een installatie telt niet mee in het percentage. " if v3 else '') + 'Niet geleverde stops zitten wel in het aantal afzetten.</p>',
           f'<h2 {H2}>3. Klachten en schade, met verbeterpunt</h2>',
           table(['Ritdag', 'Ploeg', 'Klacht', 'Wat we verbeteren'],
                 [row([e(k['ritdag'] or '–'), f"{e(k['chauffeur'])}<br>{e(k['bijrijder'])}", e(zonder_nummer(k['kort'])), e(k['verbeter'])], BAD) for k in kl_in]
                 + [row([e(k['ritdag'] or '–') + '<br><i>ouder</i>', f"{e(k['chauffeur'])}<br>{e(k['bijrijder'])}", e(zonder_nummer(k['kort'])), e(k['verbeter'])]) for k in kl_old]
                 or [row(['–', '–', 'Geen klachten', '–'])]),
           f'<h2 {H2}>4. Ritten niet correct afgesloten</h2>',
           table(['Chauffeur', 'Ritten', 'Niet zelf afgesloten', '%'],
                 [row([e(p['naam']), p['rc_eigen'], f"<b>{p['auto']}</b>", fp(pct(p['auto'], p['rc_eigen']))], BAD if pct(p['auto'], p['rc_eigen']) >= 50 and p['auto'] >= 2 else '') for p in ac if p['auto']]
                 or [row(['Iedereen sloot zijn ritten zelf af', '', '', ''])]),
           f'<h2 {H2}>5. Afwijkingen: niet geleverd</h2>',
           table(['Code', 'Afwijking', 'Aantal', 'Opvolging'],
                 [row([code or '–', e(oms), f"<b>{n}</b>", e(opvolging(code))], WARN if code in (200, 301) or code is None else '')
                  for (code, oms), n in sorted(__import__('collections').Counter((a.get('code'), a.get('omschrijving') or 'geen code gekozen') for a in af).items(), key=lambda kv: -kv[1])]
                 or [row(['–', 'Geen afwijkingen', '', ''])]),
           table(['Naam', 'Niet geleverd', 'Klant afwezig', 'Bewijs onvolledig'] + (['Niet op platform'] if v3 else []),
                 [row([e(p['naam']), f"<b>{p['afw']}</b>", p.get('afw_afwezig', 0) or '', p['afw_onvolledig'] or ''] + ([p['afw_pf'] or ''] if v3 else []), WARN if p['afw_onvolledig'] else '')
                  for p in sorted([p for p in people if p['afw']], key=lambda p: -p['afw'])]),
           '<p style="font-size:11px;color:#4b5563">Klant afwezig: eerst naar de volgende klant, bellen, foto van het huis + screenshot van de oproep, en later of als laatste terugkeren. Bewijs onvolledig = minder dan 2 foto\'s.</p>',
           (f'<h2 {H2}>6. Pakjes</h2>' + table(PAKJES_KOP, [row([(f'<b>{e(c)}</b>' if i == len(pakjes) - 1 else e(c if c != 0 else '')) for c in r]) for i, r in enumerate(pakjes)])
            + '<p style="font-size:11px;color:#4b5563">Pakjes worden niet uitgepakt en tellen niet mee in dat percentage. Niet geleverd, niet afgewerkt en niet zelf afgesloten tellen wel mee in de andere tabellen.</p>') if pakjes else '',
           f'<h2 {H2}>{7 if pakjes else 6}. Berichten per chauffeur</h2><p style="font-size:12px">De berichten per chauffeur ({len(msgs)}), klaar om via WhatsApp door te sturen, volgen in een aparte mail.</p>']
    out.append('<p style="font-size:11px;color:#6b7280">Automatisch rapport uit het Intercargo-platform. De volledige PDF met alle stops en ritten staat bij Mustafa.</p></div>')
    return '\n'.join(x for x in out if x) + '\n'

def export_tables(data, msgs, let_op=()):
    """Dezelfde cijfers als tabellen: (bladnaam, kolommen, rijen) voor Excel en CSV."""
    T, S, people, nu_echt, avg, kl, af = prepare(data)
    jn = lambda b: 'ja' if b else ''
    r1 = rond
    tabs = []
    tabs.append(('Overzicht', ['Onderdeel', 'Aantal'], [
        ['Ritten', T['ritten']], ['Thuislevering', T['ic'] - len(data.get('pakjes_ritten') or [])], *([['Pakjesritten', len(data['pakjes_ritten'])]] if data.get('pakjes_ritten') else []), ['Click & Collect', T['cc']],
        ['Stops', S['stops']], ['Installaties', S['inst']], ['Afzetten', S['afzet']], *([['Pakjes', S['pakjes']]] if S['pakjes'] else []),
        ['Niet uitgepakt', nu_echt], *([['Waarvan bij een installatie', S['nu_inst']]] if S['v3'] else []), ['% niet uitgepakt van de afzetten', r1(avg)],
        ['Vinkje fout, enkel in notitie', S.get('nu_notitie', 0)],
        ['Niet geleverd, afwijking', S['afw']], ['Klant afwezig', S.get('afw_afwezig', 0)],
        ['Klant afwezig zonder volledig bewijs', sum(1 for a in af if a['onvolledig'])],
        ['Ritten niet zelf afgesloten', T['auto']], ['Stops niet afgewerkt in de app', S['pend']],
        ['Klachten over deze periode', sum(1 for k in kl if k.get('rit_in_periode'))],
        ['Klachten over oudere ritten', sum(1 for k in kl if not k.get('rit_in_periode'))],
        *[['Let op: ' + r, ''] for r in let_op]]))
    vv = sorted([p for p in people if p['score']], key=lambda p: (-p['score'], -p['nu_echt']))
    tabs.append(('Voorvallen', ['Naam', 'Firma', 'Ritten chauffeur', 'Ritten bijrijder', 'Niet uitgepakt', 'Vinkje fout',
                                'Stops niet in app', 'Rit niet afgesloten', 'Te laat 301', 'Afwezig, bewijs onvolledig', 'Klachten', 'Schade', 'Totaal'],
                 [[p['naam'], p.get('firma') or '', p['rc'], p['rb'], p['nu_echt'], p['nu_notitie'], p['pend'], p['auto'],
                   p['afw_ch'], p['afw_onvolledig'], p['klachten'], p['schade'], p['score']] for p in vv]))
    rk = sorted([p for p in people if p['afzet'] or (S['v3'] and p['nu_echt'])], key=lambda p: (-p['nu_echt'], -p['pct']))
    xi = lambda p: [p['nu_inst']] if S['v3'] else []
    tabs.append(('Niet uitgepakt', ['Naam', 'Afzetten', 'Niet uitgepakt'] + (['Waarvan bij installatie'] if S['v3'] else []) + ['% van afzetten', 'Vinkje fout', 'Op vraag klant', 'Buren of afwezig', 'Andere reden'],
                 [[p['naam'], p['afzet'], p['nu_echt'], *xi(p), r1(p['pct']) if p['afzet'] else '', p['nu_notitie'], p['nu_klant'], p['nu_buren'], p['nu_andere']] for p in rk]))
    ov = sorted(people, key=lambda p: (-p['stops'], -(p['rc'] + p['rb'])))
    xp = lambda p: [p['pakjes']] if S['pakjes'] else []
    tabs.append(('Per persoon', ['Naam', 'Firma', 'Ritten chauffeur', 'Ritten bijrijder', 'Stops', 'Installaties', 'Afzetten'] + (['Pakjes'] if S['pakjes'] else []) + ['Niet uitgepakt',
                                 '% niet uitgepakt', 'Niet geleverd', 'Klant afwezig', 'Bewijs onvolledig'] + (['Niet op platform'] if S['v3'] else []) + ['Klantscore', 'Beoordelingen'],
                 [[p['naam'], p.get('firma') or '', p['rc'], p['rb'], p['stops'], p['inst'], p['afzet'], *xp(p), p['nu_echt'], r1(p['pct']) if p['afzet'] or not S['v3'] else '',
                   p['afw'], p.get('afw_afwezig', 0), p['afw_onvolledig'], *([p['afw_pf']] if S['v3'] else []), p['rating'] if p['n_rating'] else '', p['n_rating']] for p in ov]))
    ac = sorted([p for p in people if p['rc_eigen']], key=lambda p: (-p['auto'], -pct(p['auto'], p['rc_eigen'])))
    tabs.append(('Niet afgesloten', ['Chauffeur', 'Ritten als chauffeur', 'Niet zelf afgesloten', '%', 'Afsluiten gestart, niet afgerond'],
                 [[p['naam'], p['rc_eigen'], p['auto'], r1(pct(p['auto'], p['rc_eigen'])), p['auto_begonnen']] for p in ac]))
    tabs.append(('Stops niet in app', ['Dag', 'Rit', 'Ploeg', 'Stops open'],
                 [[x['dag'], rit(x) or None, x['ploeg'], x['pending']] for x in (data.get('pending_ritten') or [])]))
    tabs.append(('Afwijkingen', ['Dag', 'Rit', 'Klant', 'Gemeente', 'Ploeg', 'Code', 'Afwijking', "Foto's", 'Klant afwezig', 'Bewijs onvolledig', 'Notitie'],
                 [[a['dag'], rit(a) or None, a['customer_name'], a['city'], a['ploeg'], a.get('code') or '', a.get('omschrijving') or 'geen code',
                   a.get('n_fotos') or 0, jn(a.get('afw_afwezig')), jn(a['onvolledig']), kort(a.get('notitie'), 249)] for a in af]))
    tabs.append(('Klachten', ['Ontvangen', 'Ritdag', 'Soort', 'Chauffeur', 'Bijrijder', 'Klacht', 'Wat we verbeteren', 'Status', 'Rit in deze periode'],
                 [[k['ontvangen'], k['ritdag'] or '', k['type'], k['chauffeur'], k['bijrijder'], k['kort'], k['verbeter'], k['status'],
                   jn(k.get('rit_in_periode'))] for k in kl]))
    tabs.append(('Detail niet uitgepakt', ['Dag', 'Rit', 'Klant', 'Gemeente', 'Ploeg', 'Soort', 'Vinkje fout', 'Reden of notitie'],
                 [[x['dag'], x['ride_number'], x['customer_name'], x['city'], x['ploeg'], CAT.get(x['cat'], x['cat']),
                   jn(x.get('bron') == 'notitie'), kort(x['reden'], 299)] for x in (data.get('niet_uitgepakt') or [])]))
    tabs.append(('Detail niet afgesloten', ['Dag', 'Rit', 'Soort', 'Chauffeur', 'Bijrijder', 'Hoe afgesloten'],
                 [[a['dag'], a['ride_number'] or '', soort(a), a['chauffeur'], a['bijrijder'], a['hoe']]
                  for a in (data.get('auto_ritten') or [])]))
    pakjes = pakjes_rijen(data)
    if pakjes: tabs.append(('Pakjes', PAKJES_KOP, pakjes))
    tabs.append(('Berichten', ['Bericht per chauffeur'], [[m.replace('*', '')] for m in msgs]))
    return tabs

def write_xlsx(path, title, period, tabs):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    wb = Workbook(); first = True
    for name, cols, rows in tabs:
        ws = wb.active if first else wb.create_sheet(); first = False
        ws.title = name[:31]
        ws.append([f'{title} – {period}']); ws['A1'].font = Font(bold=True, size=12)
        ws.append(cols)
        for c in ws[2]:
            c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='0F2A4A')
            c.alignment = Alignment(wrap_text=True, vertical='top')
        for r in rows:
            ws.append(r)
        for i, col in enumerate(cols, 1):
            longest = max([len(str(col))] + [len(str(r[i - 1])) for r in rows if i - 1 < len(r)])
            ws.column_dimensions[get_column_letter(i)].width = 90 if name == 'Berichten' else min(60, max(8, longest + 2))
        if name == 'Berichten':
            for row in ws.iter_rows(min_row=3):
                for c in row: c.alignment = Alignment(wrap_text=True, vertical='top')
        ws.freeze_panes = 'A3'
        if rows: ws.auto_filter.ref = f"A2:{get_column_letter(len(cols))}{len(rows) + 2}"
    wb.save(path)

def write_sheet_csv(path, title, period, tabs):
    """Eén CSV met de tabellen onder elkaar, om als Google-spreadsheet op te laden. Zonder de berichten."""
    import csv
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow([f'{title} – {period}'])
        for name, cols, rows in tabs:
            if name == 'Berichten':
                continue
            w.writerow([]); w.writerow([name.upper()]); w.writerow(cols)
            for r in rows:
                w.writerow([str(v).replace('.', ',') if isinstance(v, float) else v for v in r])

def main():
    src, out, title, period = sys.argv[1:5]
    let_op = [r.strip() for r in open(sys.argv[5], encoding='utf-8') if r.strip()] if len(sys.argv) > 5 else []
    data = json.load(open(src))
    if isinstance(data, dict) and 'rows' in data:
        data = data['rows'][0]['data']
    if isinstance(data, str):
        data = json.loads(data)
    import copy
    raw = copy.deepcopy(data)
    if data.get('versie', 2) < 3 and any(a.get('ride_type') == 'enkelman' for a in data.get('auto_ritten') or []):
        print('LET OP: er zijn pakjesritten, maar deze data telt pakjes als gewone afzetten. Gebruik versie 3 van driver_stats, zie reports/README.md.', file=sys.stderr)
    page, msgs, mail = build(data, title, period, let_op)
    base = os.path.splitext(out)[0]
    tabs = export_tables(raw, msgs, let_op)
    write_xlsx(base + '.xlsx', title, period, tabs)
    write_sheet_csv(base + '.sheet.csv', title, period, tabs)
    open(base + '.html', 'w').write(page)
    open(base + '.mail.html', 'w').write(mail)
    open(base + '.berichten.txt', 'w').write('\n\n'.join(msgs))
    # tweede mail: platte tekst, makkelijk te kopiëren naar WhatsApp
    kop = (f"Berichten per chauffeur – {period}\n"
           f"Klaar om per chauffeur via WhatsApp door te sturen. De cijfers staan in de mail '{title}'.\n"
           + ('\nLet op, van de dispatch:\n' + '\n'.join('- ' + r for r in let_op) + '\n' if let_op else ''))
    sep = '\n\n' + '-' * 40 + '\n'
    open(base + '.mail_berichten.txt', 'w').write(kop + sep + sep.join(m.replace('*', '') for m in msgs) + '\n')
    subprocess.run([chrome(), '--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer',
                    f'--print-to-pdf={out}', 'file://' + os.path.abspath(base + '.html')], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print('ok', out, 'mail', len(mail), 'bytes')

if __name__ == '__main__':
    main()
