# Chauffeursstatistieken

Rapport per chauffeur en bijrijder voor het platform "Intercargo x Krëfel".

## Gebruik

1. Haal de cijfers op in de database van het platform:
   `SELECT public.driver_stats('2026-11-01', '2026-11-07') AS data;`
   De functie staat in `driver_stats.sql`. Ze is enkel voor de service role, niet voor app-gebruikers.
2. Bewaar de uitvoer als JSON en maak het rapport:
   `python3 -I reports/driver_report.py data.json rapport.pdf "Chauffeursstatistieken week 01/11 – 07/11" "1 t/m 7 november 2026"`
3. Het script maakt:
   - `rapport.pdf`: het volledige rapport met bijlagen;
   - `rapport.html`: de bron van de PDF;
   - `rapport.mail.html`: compacte versie voor de mail, met inline opmaak;
   - `rapport.mail_berichten.txt`: de berichten per chauffeur als platte tekst voor de tweede mail;
   - `rapport.berichten.txt`: dezelfde berichten met WhatsApp-opmaak;
   - `rapport.xlsx`: alle tabellen in Excel, één blad per onderdeel;
   - `rapport.sheet.csv`: de tabellen onder elkaar, om als Google-spreadsheet op te laden.

Elke zaterdag om 20:00 maakt een geplande taak het weekrapport. Ze mailt de cijfers en de berichten naar het klachtenadres van Intercargo. De PDF komt in de sessie.

## Inhoud van het rapport

1. Voorvallen per persoon: alle punten samen, met een totaal.
2. Wie heeft het vaakst niet uitgepakt: aantal en percentage van de afzetten, met de reden.
3. Installaties en afzetten per persoon.
4. Ritten niet correct afgesloten.
5. Stops niet afgewerkt in de app.
6. Afwijkingen = niet geleverd: per code en per persoon, met klant afwezig en bewijs.
7. Klachten en schade, met wat we verbeteren.
8. Per week, enkel bij een rapport over meer dan één week.

Bijlagen: A alle stops niet uitgepakt, B alle ritten niet correct afgesloten, C alle afwijkingen, D de berichten per chauffeur.

## Regels

- Een stop telt bij chauffeur en bijrijder.
- Niet uitgepakt = het vinkje "niet uitgepakt", plus de stops waar de notitie, de beoordeling of de afwijking zegt dat het toestel verpakt bleef. Dat laatste heet "vinkje fout".
  Stops waar uitpakken niet van toepassing was, tellen niet mee: afhaling in de winkel, interventie of installatie wel gebeurd. Het percentage gaat over de afzetten.
- Afwijking = de stop werd niet geleverd. Buitenlift nodig, trap te smal, annulatie en geen toestel op het platform liggen niet aan de ploeg en tellen niet mee als voorval.
- Wel als voorval:
  - code 301, te laat aangekomen en klant afwezig;
  - klant afwezig zonder volledig bewijs, dat wil zeggen minder dan 2 foto's.
- Afspraak bij klant afwezig: eerst naar de volgende klant, de klant bellen, een foto van het huis en een screenshot van de oproep nemen. Daarna later die dag of als laatste terugkeren.
- Rit niet correct afgesloten: de chauffeur sloot de rit niet zelf af. Het systeem sloot hem om 20:00, C&C om 16:30, of 10 minuten na de laatste registratie, of de dispatch zette de eindtijd achteraf recht.
  Dit telt enkel voor de chauffeur.
- Ritten die de dispatch zelf aanmaakte of achteraf invoerde, tellen niet mee voor afsluiten en open stops.
- Klachten = klacht- en schadedossiers over ritten in de periode, plus dossiers die in de periode binnenkwamen over oudere ritten. Het verbeterpunt volgt uit trefwoorden in de klacht. Eerst wat in de kern van de klacht staat.
- Voorvallen totaal = niet uitgepakt + stops niet in de app + ritten niet zelf afgesloten + te laat + klant afwezig zonder volledig bewijs + klachten + schade. Rood vanaf 15, oranje vanaf 8.
