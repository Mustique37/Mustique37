#!/usr/bin/env python3
"""Chauffeursstatistieken Intercargo x Krëfel -> PDF + mail-HTML + berichten per chauffeur.

Gebruik:
  python3 reports/driver_report.py <data.json> <uit.pdf> "<titel>" "<periode-tekst>"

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

def chrome():
    if os.path.exists('/opt/pw-browsers/chromium'):
        return '/opt/pw-browsers/chromium'
    c = sorted(glob.glob('/opt/pw-browsers/chromium-*/chrome-linux*/chrome'))
    return c[-1] if c else 'chromium'

e = lambda s: html.escape(str(s if s is not None else ''))
def pct(a, b): return (100.0 * a / b) if b else 0.0
def fp(v): return f"{v:.1f}".replace('.', ',') + '%'
def nl(n): return f"{n:,}".replace(',', '.')
def clean(n):
    n = re.sub(r'^\s*\d+\.\s*', '', str(n or '')).strip()
    return re.sub(r'\s*\((zondag)\)\s*$', '', n, flags=re.I).strip() or '–'

CAT = {'klant': 'op vraag klant', 'buren': 'bij buren / klant afwezig', 'nvt': 'niet van toepassing', 'andere': 'andere reden'}

# Verbeterpunten per soort klacht (op titel + omschrijving). Volgorde = belang.
VERBETER = [
    (r'cash|20 euro|geld (aan|gegeven)|betaald aan de bezorger', 'Nooit geld aannemen van een klant. Extra werk loopt altijd via Krëfel of de dispatch.'),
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
    b = k.get('beschrijving') or ''
    kern = (titel + ' ' + eerste_zin(b)).lower()
    alles = (titel + ' ' + b).lower()
    # eerst wat in de kern van de klacht staat, dan wat verder in de tekst staat
    hits = [t for pat, t in VERBETER if re.search(pat, kern)]
    n = 3 if len(hits) >= 3 else 2          # 3 punten enkel als ze alle 3 in de kern van de klacht staan
    hits += [t for pat, t in VERBETER if re.search(pat, alles) and t not in hits]
    return ' '.join(hits[:n]) if hits else 'Bespreken met de ploeg; de dispatch volgt op.'

def klacht_kort(k):
    t = re.sub(r'^\s*klacht\s+kr[eë]fel\s*[—-]\s*', '', k.get('titel') or '', flags=re.I)
    first = eerste_zin(k.get('beschrijving') or '')
    return (first[:260] + ('…' if len(first) > 260 else '')) if first else t

def prepare(data):
    T, S = data['totaal'], data['stops']
    people = [p for p in (data.get('personen') or []) if (p['stops'] or p['rc'] or p['rb'] or p['klachten'] or p.get('schade'))]
    for p in people:
        p['naam'] = clean(p['naam'])
        p['nu_echt'] = p['nu'] - p['nu_nvt']
        p['pct'] = pct(p['nu_echt'], p['afzet'])
        p.setdefault('nu_notitie', 0); p.setdefault('schade', 0); p.setdefault('afw_ch', 0)
        p['score'] = p['nu_echt'] + p['pend'] + p['auto'] + p['afw_ch'] + p['klachten'] + p['schade']
    nu_echt = S['nu'] - S['nu_nvt']
    avg = pct(nu_echt, S['afzet'])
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
        p['score'] += p['afw_onvolledig']
    for a in (data.get('auto_ritten') or []):
        a['chauffeur'] = clean(a.get('chauffeur')); a['bijrijder'] = clean(a.get('bijrijder')) if a.get('bijrijder') else '–'
    for x in (data.get('pending_ritten') or []):
        x['ploeg'] = ' & '.join(clean(n) for n in (x.get('ploeg') or '').split(' & ')) if x.get('ploeg') else '–'
    return T, S, people, nu_echt, avg, kl, af

def cls_nu(p, avg):
    if p['pct'] >= max(avg * 1.5, 1): return 'bad'
    if p['pct'] > avg: return 'warn'
    return ''

def messages(people, avg, period, kl):
    out = []
    for p in sorted([p for p in people if p['stops'] or p['rc']], key=lambda p: p['naam'].lower()):
        lines = [f"*{p['naam']}* – {period}",
                 f"Ritten: {p['rc']} als chauffeur, {p['rb']} als bijrijder" + (f", waarvan {p['cc']} Click & Collect" if p['cc'] else '')]
        if p['stops']:
            lines.append(f"Stops: {p['stops']}, waarvan {p['inst']} installaties en {p['afzet']} afzetten")
            lines.append(f"Niet uitgepakt: {p['nu_echt']} keer, {fp(p['pct'])} van je afzetten. Gemiddelde van iedereen: {fp(avg)}")
            if p['nu_notitie']:
                lines.append(f"Waarvan {p['nu_notitie']} keer 'met verpakking' in de notitie, maar het vinkje stond op uitgepakt")
            lines.append(f"Stops niet afgewerkt in de app: {p['pend']}")
        if p['rc']:
            lines.append(f"Ritten niet zelf afgesloten: {p['auto']} van {p['rc']}")
        if p['afw']:
            lines.append(f"Niet geleverd (afwijking): {p['afw']}" + (f", waarvan {p['afw_afwezig']} keer klant afwezig" if p.get('afw_afwezig') else ''))
        if p['afw_ch']:
            lines.append(f"Te laat aangekomen, klant afwezig: {p['afw_ch']}")
        lines.append(f"Klachten: {p['klachten']}" + (f", schadedossiers: {p['schade']}" if p['schade'] else ''))
        if p['n_rating']:
            lines.append(f"Klantscore: {str(p['rating']).replace('.', ',')}/5 uit {p['n_rating']} beoordelingen")
        tips = []
        if p['afzet'] and p['pct'] > avg and p['nu_echt'] >= 2:
            tips.append("Pak elk toestel uit bij de klant en neem de verpakking mee. Alleen als de klant het echt weigert, laat je het verpakt en noteer je waarom.")
        if p['nu_notitie']:
            tips.append("Laat je een toestel verpakt, duid dan ook 'niet uitgepakt' aan in de app en schrijf de reden erbij.")
        if p['pend']:
            tips.append("Werk elke stop af in de app: foto's, uitpakken en handtekening.")
        if p['auto']:
            tips.append("Sluit je rit zelf af in de app na je laatste stop. Anders sluit het systeem hem automatisch en kloppen je uren niet.")
        if p['afw_ch']:
            tips.append("Bel de klant 30 minuten op voorhand en meld elke vertraging aan de dispatch.")
        if p.get('afw_afwezig'):
            tips.append("Klant afwezig: rij eerst door naar de volgende klant en bel de klant. Neem een foto van het huis en een screenshot van je oproep, en spreek af om later vandaag of als laatste terug te komen. Wij willen bijna alles geleverd krijgen."
                        + (f" {p['afw_onvolledig']} keer ontbrak dat bewijs." if p.get('afw_onvolledig') else ''))
        for k in kl:
            if k.get('rit_in_periode') and p['naam'] in (k['chauffeur'], k['bijrijder']):
                tips.append(f"Klacht van {k['ritdag']}: {k['verbeter']}")
        if not tips:
            tips.append("Goed gewerkt, ga zo door! 👍")
        lines += [('⚠️ ' + t) if not t.startswith('Goed') else t for t in tips]
        out.append('\n'.join(lines))
    return out

def build(data, title, period):
    T, S, people, nu_echt, avg, kl, af = prepare(data)
    kl_in = [k for k in kl if k.get('rit_in_periode')]
    kl_old = [k for k in kl if not k.get('rit_in_periode')]

    def tile(v, l, sub=''):
        return f'<div class="tile"><div class="v">{v}</div><div class="l">{e(l)}</div><div class="s">{e(sub)}</div></div>'
    tiles = ''.join([
        tile(nl(T['ritten']), 'ritten', f"{T['ic']} thuislevering · {T['cc']} Click & Collect"),
        tile(nl(S['stops']), 'stops', f"{nl(S['inst'])} installaties · {nl(S['afzet'])} afzetten"),
        tile(fp(avg), 'niet uitgepakt', f"{nu_echt} van {nl(S['afzet'])} afzetten · {S.get('nu_notitie', 0)} enkel in notitie"),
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
    rk = sorted([p for p in people if p['afzet'] >= 5], key=lambda p: (-p['nu_echt'], -p['pct']))
    r1 = ''.join(f"<tr class='{cls_nu(p, avg)}'><td>{e(p['naam'])}</td><td>{p['afzet']}</td><td><b>{p['nu_echt']}</b></td><td><b>{fp(p['pct'])}</b></td>"
                 f"<td>{p['nu_notitie'] or ''}</td><td>{p['nu_klant']}</td><td>{p['nu_buren']}</td><td>{p['nu_andere']}</td></tr>" for p in rk)

    # 3. overzicht per persoon
    ov = sorted(people, key=lambda p: (-p['stops'], -(p['rc'] + p['rb'])))
    r2 = ''.join(
        f"<tr><td>{e(p['naam'])}</td><td>{p['rc']} / {p['rb']}</td><td>{p['stops']}</td><td>{p['inst']}</td><td>{p['afzet']}</td>"
        f"<td class='{cls_nu(p, avg)}'>{p['nu_echt']} · {fp(p['pct'])}</td><td>{p['afw']}</td>"
        f"<td>{(str(p['rating']).replace('.', ',') + ' (' + str(p['n_rating']) + ')') if p['n_rating'] else '–'}</td></tr>"
        for p in ov)

    # 4. niet correct afgesloten per chauffeur
    ac = sorted([p for p in people if p['rc']], key=lambda p: (-p['auto'], -pct(p['auto'], p['rc'])))
    r_ac = ''.join(f"<tr class='{'bad' if pct(p['auto'], p['rc']) >= 50 and p['auto'] >= 2 else 'warn' if p['auto'] else ''}'><td>{e(p['naam'])}</td><td>{p['rc']}</td><td><b>{p['auto']}</b></td><td>{fp(pct(p['auto'], p['rc']))}</td><td>{p['auto_begonnen'] or ''}</td></tr>"
                   for p in ac if p['auto']) or "<tr><td colspan='5'>Iedereen sloot zijn ritten zelf af</td></tr>"

    # 5. stops niet afgewerkt
    r4 = ''.join(f"<tr><td>{e(x['dag'])}</td><td>{e(x['ride_number'])}</td><td>{e(x['ploeg'])}</td><td><b>{x['pending']}</b></td></tr>" for x in (data.get('pending_ritten') or [])) or "<tr><td colspan='4'>Geen</td></tr>"

    # 6. afwijkingen
    import collections as _c
    per_code = _c.Counter((a.get('code'), a.get('omschrijving') or 'geen code gekozen') for a in af)
    r_codes = ''.join(f"<tr class='{'warn' if code in (200, 301) or code is None else ''}'><td>{code or '–'}</td><td>{e(oms)}</td><td><b>{n}</b></td><td>{e(opvolging(code))}</td></tr>"
                      for (code, oms), n in sorted(per_code.items(), key=lambda kv: -kv[1])) or "<tr><td colspan='4'>Geen afwijkingen</td></tr>"
    pa = sorted([p for p in people if p['afw']], key=lambda p: (-p['afw'], -p.get('afw_afwezig', 0)))
    r_pa = ''.join(f"<tr class='{'bad' if p['afw_onvolledig'] >= 3 else 'warn' if p['afw_onvolledig'] else ''}'><td>{e(p['naam'])}</td><td>{p['stops']}</td><td><b>{p['afw']}</b></td><td>{fp(pct(p['afw'], p['stops']))}</td><td>{p.get('afw_afwezig', 0) or ''}</td><td>{p['afw_onvolledig'] or ''}</td></tr>" for p in pa) or "<tr><td colspan='6'>Geen</td></tr>"
    rd = ''.join(f"<tr class='{'warn' if a['onvolledig'] else ''}'><td>{e(a['dag'])}</td><td>{e(a['ride_number'])}</td><td>{e(a['customer_name'])} <span class='small'>{e(a['city'])}</span></td><td>{e(a['ploeg'])}</td>"
                 f"<td>{a.get('code') or '–'} {e(a.get('omschrijving') or 'geen code')}</td><td>{('<b>' + str(a.get('n_fotos') or 0) + '</b>') if a['onvolledig'] else (a.get('n_fotos') or 0)}</td><td>{e((a.get('notitie') or '')[:160])}</td></tr>" for a in af) or "<tr><td colspan='7'>Geen</td></tr>"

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
    r6 = ''.join(f"<tr><td>{wlabel(w['wk'])}</td><td>{w['ritten']}</td><td>{w['stops']}</td><td>{w['afzet']}</td><td>{w['nu']}</td><td>{fp(pct(w['nu'], w['afzet']))}</td><td>{w.get('auto', 0)}</td></tr>" for w in wk)

    # bijlagen
    rl = ''.join(f"<tr class='{'muted' if x['cat']=='nvt' else 'warn' if x.get('bron')=='notitie' else ''}'><td>{e(x['dag'])}</td><td>{e(x['ride_number'])}</td><td>{e(x['customer_name'])}<br><span class='small'>{e(x['city'])}</span></td>"
                 f"<td>{e(x['ploeg'])}</td><td>{e(CAT.get(x['cat'], x['cat']))}{'<br><b>vinkje fout</b>' if x.get('bron')=='notitie' else ''}</td><td>{e((x['reden'] or '(geen reden)')[:180])}</td></tr>"
                 for x in (data.get('niet_uitgepakt') or []))
    ra = ''.join(f"<tr><td>{e(a['dag'])}</td><td>{e(a['ride_number'] or '–')}</td><td>{'C&C' if a['ride_type']=='click_collect' else 'IC'}</td><td>{e(a['chauffeur'])}</td><td>{e(a['bijrijder'])}</td><td>{e(a['hoe'])}{' · afsluiten gestart' if a.get('begonnen') else ''}</td></tr>"
                 for a in (data.get('auto_ritten') or [])) or "<tr><td colspan='6'>Geen</td></tr>"

    msgs = messages(people, avg, period, kl)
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
table{width:100%;border-collapse:collapse;font-size:7.9pt;margin:1mm 0 2mm}
th{background:#0f2a4a;color:#fff;text-align:left;padding:1.3mm 1.6mm;font-weight:600;font-size:7.5pt}
td{border-bottom:1px solid #e5e7eb;padding:1.1mm 1.6mm;vertical-align:top} tr{break-inside:avoid}
tr.bad td, td.bad{background:#fde8e8} tr.warn td, td.warn{background:#fff6e0} tr.muted td{color:#6b7280}
.pb{break-before:page}
table.dense{font-size:7pt;table-layout:fixed} table.dense td{padding:.6mm 1.2mm;word-wrap:break-word} table.dense th{padding:.9mm 1.2mm;font-size:7pt}
.msgs{columns:2;column-gap:4mm} .msg{break-inside:avoid;border:1px solid #d1d5db;border-left:3px solid #0f2a4a;border-radius:1.5mm;padding:2mm 2.5mm;margin:0 0 3mm;font-size:8pt;background:#fafafa}
"""
    body = f"""
<div class="top"><div class="brand">INTERCARGO</div><div class="meta">{e(period)}</div></div>
<h1>{e(title)}</h1>
<div class="sub">Bron: onze app. Ritten, stops, vinkjes en notities bij het uitpakken, afwijkingen, afsluiten van ritten en klacht- en schadedossiers.</div>
<div class="tiles">{tiles}</div>
<p class="note">Een stop telt bij beide ploegleden: chauffeur en bijrijder. “Niet uitgepakt” telt het vinkje “niet uitgepakt” én de stops waar de notitie zegt dat het toestel verpakt bleef (“met verpakking”, “niet uitverpakt”, “niet openen”), ook als het vinkje op uitgepakt stond. Uitzondering: stops waar uitpakken niet van toepassing was. Het percentage is berekend op de afzetten zonder installatie. Een afwijking betekent: niet geleverd. Wij willen (bijna) alles geleverd krijgen. Afwijkingen zoals buitenlift nodig of trap te smal liggen niet aan de chauffeur en tellen niet mee in de voorvallen. Wel mee: te laat aangekomen (code 301) en klant afwezig zonder volledig bewijs, dat wil zeggen minder dan 2 foto's: het huis en een screenshot van de oproep.</p>

<h2>1. Voorvallen per persoon</h2>
<table><tr><th>Naam</th><th>Firma</th><th>Ritten chauf. / bijr.</th><th>Niet uitgepakt</th><th>waarvan vinkje fout</th><th>Stops niet in app</th><th>Rit niet afgesloten</th><th>Te laat (301)</th><th>Afwezig, bewijs onvolledig</th><th>Klachten</th><th>Schade</th><th>Totaal</th></tr>{r_vv}</table>
<p class="note">Totaal = niet uitgepakt + stops niet afgewerkt in de app + ritten niet zelf afgesloten (enkel als chauffeur) + te laat + klant afwezig zonder volledig bewijs + klachten + schadedossiers over ritten in deze periode. Rood = 15 of meer, oranje = 8 of meer.</p>

<h2>2. Wie heeft het vaakst niet uitgepakt?</h2>
<table><tr><th>Naam</th><th>Afzetten</th><th>Niet uitgepakt</th><th>% van afzetten</th><th>Vinkje fout</th><th>Op vraag klant</th><th>Buren / afwezig</th><th>Andere reden</th></tr>{r1}</table>
<p class="note">Rood = minstens anderhalve keer het gemiddelde van {fp(avg)}. Oranje = boven het gemiddelde. “Vinkje fout” = de notitie zegt dat het toestel verpakt bleef, maar in de app stond uitgepakt. De redenen per stop staan in bijlage A.</p>

<h2>3. Installaties en afzetten per persoon</h2>
<table><tr><th>Naam</th><th>Ritten chauf. / bijr.</th><th>Stops</th><th>Install.</th><th>Afzetten</th><th>Niet uitgepakt</th><th>Afwijkingen (info)</th><th>Klantscore</th></tr>{r2}</table>
<p class="note">Afwijkingen staan er ter info: die liggen meestal niet aan de ploeg.</p>

<h2>4. Ritten niet correct afgesloten</h2>
<table><tr><th>Chauffeur</th><th>Ritten als chauffeur</th><th>Niet zelf afgesloten</th><th>%</th><th>Afsluiten gestart, niet afgerond</th></tr>{r_ac}</table>
<p class="note">De chauffeur sloot de rit niet af in de app: het systeem sloot hem om 20:00 (C&amp;C om 16:30) of 10 minuten na de laatste foto, of de dispatch moest de eindtijd achteraf rechtzetten. Ritten die de dispatch zelf aanmaakte, tellen niet mee. De lijst staat in bijlage B.</p>

<h2>5. Stops niet afgewerkt in de app</h2>
<table><tr><th>Dag</th><th>Rit</th><th>Ploeg</th><th>Stops open</th></tr>{r4}</table>
<p class="note">Stops die nog op “wachtend” stonden toen de rit afgesloten werd. Ritten die de dispatch zelf aanmaakte, tellen niet mee.</p>

<h2>6. Afwijkingen: niet geleverd</h2>
<table><tr><th>Code</th><th>Afwijking</th><th>Aantal</th><th>Opvolging</th></tr>{r_codes}</table>
<table><tr><th>Naam</th><th>Stops</th><th>Niet geleverd</th><th>%</th><th>Klant afwezig</th><th>Bewijs onvolledig</th></tr>{r_pa}</table>
<p class="note">Elke afwijking is een stop die niet geleverd werd. Klant afwezig: rij eerst naar de volgende klant, bel de klant, neem een foto van het huis en een screenshot van de oproep, en spreek af om later die dag of als laatste terug te komen. “Bewijs onvolledig” = minder dan 2 foto's bij een klant afwezig. Alle afwijkingen staan in bijlage C.</p>

<h2>7. Klachten en schade, met verbeterpunt</h2>
<table><tr><th>Binnen</th><th>Ritdag</th><th>Soort</th><th>Ploeg</th><th>Klacht</th><th>Wat we verbeteren</th><th>Status</th></tr>{r5}</table>
<p class="note">Rood = klacht over een rit in deze periode. De andere klachten kwamen in deze periode binnen maar gaan over oudere ritten.</p>

{('<h2>8. Per week</h2><table><tr><th>Week (zo – za)</th><th>Ritten</th><th>Stops</th><th>Afzetten</th><th>Niet uitgepakt</th><th>%</th><th>Ritten niet afgesloten</th></tr>' + r6 + '</table>') if len(wk) > 1 else ''}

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
    page = f"<!doctype html><html lang='nl'><head><meta charset='utf-8'><title>{e(title)}</title><style>{css}</style></head><body>{body}</body></html>"
    return page, msgs, mail_html(title, period, T, S, people, nu_echt, avg, kl_in, kl_old, vv, rk, ac, msgs, af)

def mail_html(title, period, T, S, people, nu_echt, avg, kl_in, kl_old, vv, rk, ac, msgs, af):
    """Compacte HTML voor de mail: inline stijlen, geen bijlagen."""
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
           table(['Ritten', 'Stops', 'Installaties', 'Afzetten', 'Niet uitgepakt', 'Vinkje fout', 'Niet geleverd', 'Niet afgesloten', 'Stops niet in app', 'Klachten'],
                 [row([T['ritten'], S['stops'], S['inst'], S['afzet'], f"{nu_echt} ({fp(avg)})", S.get('nu_notitie', 0), S['afw'], T['auto'], S['pend'],
                       f"{len(kl_in)} + {len(kl_old)} ouder"])]),
           f'<h2 {H2}>1. Voorvallen per persoon</h2>',
           table(['Naam', 'Niet uitgepakt', 'Vinkje fout', 'Stops niet in app', 'Rit niet afgesloten', 'Te laat', 'Afwezig zonder bewijs', 'Klachten', 'Schade', 'Totaal'],
                 [row([e(p['naam']), p['nu_echt'], p['nu_notitie'] or '', p['pend'] or '', p['auto'] or '', p['afw_ch'] or '', p['afw_onvolledig'] or '', p['klachten'] or '', p['schade'] or '', f"<b>{p['score']}</b>"],
                      BAD if p['score'] >= 15 else WARN if p['score'] >= 8 else '') for p in vv]),
           '<p style="font-size:11px;color:#4b5563">Totaal = niet uitgepakt + stops niet in de app + ritten niet zelf afgesloten (als chauffeur) + te laat + klant afwezig zonder volledig bewijs + klachten + schade. Afwijkingen zoals buitenlift of trap te smal tellen niet mee. Rood = 15 of meer, oranje = 8 of meer.</p>',
           f'<h2 {H2}>2. Wie heeft het vaakst niet uitgepakt?</h2>',
           table(['Naam', 'Afzetten', 'Niet uitgepakt', '%', 'Op vraag klant', 'Andere reden'],
                 [row([e(p['naam']), p['afzet'], f"<b>{p['nu_echt']}</b>", f"<b>{fp(p['pct'])}</b>", p['nu_klant'], p['nu_andere'] + p['nu_buren']],
                      BAD if cls_nu(p, avg) == 'bad' else WARN if cls_nu(p, avg) == 'warn' else '') for p in rk if p['nu_echt']]),
           f'<p style="font-size:11px;color:#4b5563">Gemiddelde: {fp(avg)} van de afzetten. Stops met een afwijking (niet geleverd) tellen hier niet mee.</p>',
           f'<h2 {H2}>3. Klachten en schade, met verbeterpunt</h2>',
           table(['Ritdag', 'Ploeg', 'Klacht', 'Wat we verbeteren'],
                 [row([e(k['ritdag'] or '–'), f"{e(k['chauffeur'])}<br>{e(k['bijrijder'])}", e(k['kort']), e(k['verbeter'])], BAD) for k in kl_in]
                 + [row([e(k['ritdag'] or '–') + '<br><i>ouder</i>', f"{e(k['chauffeur'])}<br>{e(k['bijrijder'])}", e(k['kort']), e(k['verbeter'])]) for k in kl_old]
                 or [row(['–', '–', 'Geen klachten', '–'])]),
           f'<h2 {H2}>4. Ritten niet correct afgesloten</h2>',
           table(['Chauffeur', 'Ritten', 'Niet zelf afgesloten', '%'],
                 [row([e(p['naam']), p['rc'], f"<b>{p['auto']}</b>", fp(pct(p['auto'], p['rc']))], BAD if pct(p['auto'], p['rc']) >= 50 and p['auto'] >= 2 else '') for p in ac if p['auto']]
                 or [row(['Iedereen sloot zijn ritten zelf af', '', '', ''])]),
           f'<h2 {H2}>5. Afwijkingen: niet geleverd</h2>',
           table(['Code', 'Afwijking', 'Aantal', 'Opvolging'],
                 [row([code or '–', e(oms), f"<b>{n}</b>", e(opvolging(code))], WARN if code in (200, 301) or code is None else '')
                  for (code, oms), n in sorted(__import__('collections').Counter((a.get('code'), a.get('omschrijving') or 'geen code gekozen') for a in af).items(), key=lambda kv: -kv[1])]
                 or [row(['–', 'Geen afwijkingen', '', ''])]),
           table(['Naam', 'Niet geleverd', 'Klant afwezig', 'Bewijs onvolledig'],
                 [row([e(p['naam']), f"<b>{p['afw']}</b>", p.get('afw_afwezig', 0) or '', p['afw_onvolledig'] or ''], WARN if p['afw_onvolledig'] else '')
                  for p in sorted([p for p in people if p['afw']], key=lambda p: -p['afw'])]),
           '<p style="font-size:11px;color:#4b5563">Klant afwezig: eerst naar de volgende klant, bellen, foto van het huis + screenshot van de oproep, en later of als laatste terugkeren. Bewijs onvolledig = minder dan 2 foto\'s.</p>',
           f'<h2 {H2}>6. Berichten per chauffeur</h2><p style="font-size:12px">De berichten per chauffeur ({len(msgs)}), klaar om via WhatsApp door te sturen, volgen in een aparte mail.</p>']
    out.append('<p style="font-size:11px;color:#6b7280">Automatisch rapport uit het Intercargo-platform. De volledige PDF met alle stops en ritten staat bij Mustafa.</p></div>')
    return '\n'.join(out) + '\n'

def export_tables(data, msgs):
    """Dezelfde cijfers als tabellen: (bladnaam, kolommen, rijen) voor Excel en CSV."""
    T, S, people, nu_echt, avg, kl, af = prepare(data)
    jn = lambda b: 'ja' if b else ''
    r1 = lambda v: round(v, 1)
    tabs = []
    tabs.append(('Overzicht', ['Onderdeel', 'Aantal'], [
        ['Ritten', T['ritten']], ['Thuislevering', T['ic']], ['Click & Collect', T['cc']],
        ['Stops', S['stops']], ['Installaties', S['inst']], ['Afzetten', S['afzet']],
        ['Niet uitgepakt', nu_echt], ['% niet uitgepakt van de afzetten', r1(avg)],
        ['Vinkje fout, enkel in notitie', S.get('nu_notitie', 0)],
        ['Niet geleverd, afwijking', S['afw']], ['Klant afwezig', S.get('afw_afwezig', 0)],
        ['Klant afwezig zonder volledig bewijs', sum(1 for a in af if a['onvolledig'])],
        ['Ritten niet zelf afgesloten', T['auto']], ['Stops niet afgewerkt in de app', S['pend']],
        ['Klachten over deze periode', sum(1 for k in kl if k.get('rit_in_periode'))],
        ['Klachten over oudere ritten', sum(1 for k in kl if not k.get('rit_in_periode'))]]))
    vv = sorted([p for p in people if p['score']], key=lambda p: (-p['score'], -p['nu_echt']))
    tabs.append(('Voorvallen', ['Naam', 'Firma', 'Ritten chauffeur', 'Ritten bijrijder', 'Niet uitgepakt', 'Vinkje fout',
                                'Stops niet in app', 'Rit niet afgesloten', 'Te laat 301', 'Afwezig zonder bewijs', 'Klachten', 'Schade', 'Totaal'],
                 [[p['naam'], p.get('firma') or '', p['rc'], p['rb'], p['nu_echt'], p['nu_notitie'], p['pend'], p['auto'],
                   p['afw_ch'], p['afw_onvolledig'], p['klachten'], p['schade'], p['score']] for p in vv]))
    rk = sorted([p for p in people if p['afzet']], key=lambda p: (-p['nu_echt'], -p['pct']))
    tabs.append(('Niet uitgepakt', ['Naam', 'Afzetten', 'Niet uitgepakt', '% van afzetten', 'Vinkje fout', 'Op vraag klant', 'Buren of afwezig', 'Andere reden'],
                 [[p['naam'], p['afzet'], p['nu_echt'], r1(p['pct']), p['nu_notitie'], p['nu_klant'], p['nu_buren'], p['nu_andere']] for p in rk]))
    ov = sorted(people, key=lambda p: (-p['stops'], -(p['rc'] + p['rb'])))
    tabs.append(('Per persoon', ['Naam', 'Firma', 'Ritten chauffeur', 'Ritten bijrijder', 'Stops', 'Installaties', 'Afzetten', 'Niet uitgepakt',
                                 '% niet uitgepakt', 'Niet geleverd', 'Klant afwezig', 'Bewijs onvolledig', 'Klantscore', 'Beoordelingen'],
                 [[p['naam'], p.get('firma') or '', p['rc'], p['rb'], p['stops'], p['inst'], p['afzet'], p['nu_echt'], r1(p['pct']),
                   p['afw'], p.get('afw_afwezig', 0), p['afw_onvolledig'], p['rating'] if p['n_rating'] else '', p['n_rating']] for p in ov]))
    ac = sorted([p for p in people if p['rc']], key=lambda p: (-p['auto'], -pct(p['auto'], p['rc'])))
    tabs.append(('Niet afgesloten', ['Chauffeur', 'Ritten als chauffeur', 'Niet zelf afgesloten', '%', 'Afsluiten gestart, niet afgerond'],
                 [[p['naam'], p['rc'], p['auto'], r1(pct(p['auto'], p['rc'])), p['auto_begonnen']] for p in ac]))
    tabs.append(('Stops niet in app', ['Dag', 'Rit', 'Ploeg', 'Stops open'],
                 [[x['dag'], x['ride_number'], x['ploeg'], x['pending']] for x in (data.get('pending_ritten') or [])]))
    tabs.append(('Afwijkingen', ['Dag', 'Rit', 'Klant', 'Gemeente', 'Ploeg', 'Code', 'Afwijking', "Foto's", 'Klant afwezig', 'Bewijs onvolledig', 'Notitie'],
                 [[a['dag'], a['ride_number'], a['customer_name'], a['city'], a['ploeg'], a.get('code') or '', a.get('omschrijving') or 'geen code',
                   a.get('n_fotos') or 0, jn(a.get('afw_afwezig')), jn(a['onvolledig']), (a.get('notitie') or '')[:300]] for a in af]))
    tabs.append(('Klachten', ['Ontvangen', 'Ritdag', 'Soort', 'Chauffeur', 'Bijrijder', 'Klacht', 'Wat we verbeteren', 'Status', 'Rit in deze periode'],
                 [[k['ontvangen'], k['ritdag'] or '', k['type'], k['chauffeur'], k['bijrijder'], k['kort'], k['verbeter'], k['status'],
                   jn(k.get('rit_in_periode'))] for k in kl]))
    tabs.append(('Detail niet uitgepakt', ['Dag', 'Rit', 'Klant', 'Gemeente', 'Ploeg', 'Soort', 'Vinkje fout', 'Reden of notitie'],
                 [[x['dag'], x['ride_number'], x['customer_name'], x['city'], x['ploeg'], CAT.get(x['cat'], x['cat']),
                   jn(x.get('bron') == 'notitie'), (x['reden'] or '')[:300]] for x in (data.get('niet_uitgepakt') or [])]))
    tabs.append(('Detail niet afgesloten', ['Dag', 'Rit', 'Soort', 'Chauffeur', 'Bijrijder', 'Hoe afgesloten'],
                 [[a['dag'], a['ride_number'] or '', 'C&C' if a['ride_type'] == 'click_collect' else 'IC', a['chauffeur'], a['bijrijder'], a['hoe']]
                  for a in (data.get('auto_ritten') or [])]))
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
    data = json.load(open(src))
    if isinstance(data, dict) and 'rows' in data:
        data = data['rows'][0]['data']
    if isinstance(data, str):
        data = json.loads(data)
    import copy
    raw = copy.deepcopy(data)
    page, msgs, mail = build(data, title, period)
    base = os.path.splitext(out)[0]
    tabs = export_tables(raw, msgs)
    write_xlsx(base + '.xlsx', title, period, tabs)
    write_sheet_csv(base + '.sheet.csv', title, period, tabs)
    open(base + '.html', 'w').write(page)
    open(base + '.mail.html', 'w').write(mail)
    open(base + '.berichten.txt', 'w').write('\n\n'.join(msgs))
    # tweede mail: platte tekst, makkelijk te kopiëren naar WhatsApp
    kop = (f"Berichten per chauffeur – {period}\n"
           f"Klaar om per chauffeur via WhatsApp door te sturen. De cijfers staan in de mail '{title}'.\n")
    sep = '\n\n' + '-' * 40 + '\n'
    open(base + '.mail_berichten.txt', 'w').write(kop + sep + sep.join(m.replace('*', '') for m in msgs) + '\n')
    subprocess.run([chrome(), '--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer',
                    f'--print-to-pdf={out}', 'file://' + os.path.abspath(base + '.html')], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print('ok', out, 'mail', len(mail), 'bytes')

if __name__ == '__main__':
    main()
