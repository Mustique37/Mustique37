# Chauffeursstatistieken

Rapport per chauffeur en bijrijder voor het platform "Intercargo x Krëfel".

## Gebruik

1. Haal de cijfers op in de database van het platform:
   `SELECT public.driver_stats('2026-11-01', '2026-11-07') AS data;`
   De functie staat in `driver_stats.sql`. Ze is enkel voor de service role, niet voor app-gebruikers.
2. Bewaar de uitvoer als JSON en maak het rapport:
   `python3 -I reports/driver_report.py data.json rapport.pdf "Chauffeursstatistieken week 01/11 – 07/11" "1 t/m 7 november 2026"`
   Zet er eventueel een tekstbestand achter met één opmerking per regel. Die opmerkingen komen als "Let op, van de dispatch" bovenaan in het rapport, de mails en de Excel.
3. Het script maakt:
   - `rapport.pdf`: het volledige rapport met bijlagen;
   - `rapport.html`: de bron van de PDF;
   - `rapport.mail.html`: compacte versie voor de mail, met inline opmaak;
   - `rapport.mail_berichten.txt`: de berichten per chauffeur als platte tekst voor de tweede mail;
   - `rapport.berichten.txt`: dezelfde berichten met WhatsApp-opmaak;
   - `rapport.xlsx`: alle tabellen in Excel, één blad per onderdeel;
   - `rapport.sheet.csv`: de tabellen onder elkaar, om als Google-spreadsheet op te laden.

Het script leest twee versies van de cijfers. Staat er `"versie": 3` in de JSON, dan staan de pakjes apart en gaat het percentage enkel over de afzetten. Zonder versie rekent het zoals vroeger.

Zet geen tour-, rit- of bestelnummers in de platte tekst van de statistiekenmails. Het platform kan zo een mail anders verkeerd lezen.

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
9. Pakjes: één regel per pakjesrit, enkel als er pakjesritten waren.

Bijlagen: A alle stops niet uitgepakt, B alle ritten niet correct afgesloten, C alle afwijkingen, D de berichten per chauffeur.

## Regels

- Een stop telt bij chauffeur en bijrijder.
- Pakjes, ritsoort `enkelman`, zijn geen installatie en geen afzet. Ze worden niet uitgepakt. Niet geleverd, niet afgewerkt en niet zelf afgesloten tellen er wel mee. Versie 3.
- Niet uitgepakt = het vinkje "niet uitgepakt", plus de stops waar de notitie, de beoordeling of de afwijking zegt dat het toestel verpakt bleef. Dat laatste heet "vinkje fout".
  Versie 3 herkent meer notities: ook "klant wil niet open", "zelf uitpakken", "ingepakt gewenst" en dezelfde zin in het Bulgaars of Turks.
  Stops waar uitpakken niet van toepassing was, tellen niet mee: afhaling in de winkel, interventie of installatie wel gebeurd. Het percentage gaat over de afzetten.
  Niet uitgepakt bij een installatie telt als voorval, maar niet in het percentage. Zo kan het nooit boven 100% komen. Versie 3.
- Afwijking = de stop werd niet geleverd. Buitenlift nodig, trap te smal, annulatie en geen toestel op het platform liggen niet aan de ploeg en tellen niet mee als voorval.
  Is de stop daarna toch geleverd, dan is het geen afwijking meer. Versie 3.
- Wel als voorval:
  - code 301, te laat aangekomen en klant afwezig;
  - klant afwezig zonder volledig bewijs, dat wil zeggen minder dan 2 foto's.
- Afspraak bij klant afwezig: eerst naar de volgende klant, de klant bellen, een foto van het huis en een screenshot van de oproep nemen. Daarna later die dag of als laatste terugkeren.
- Rit niet correct afgesloten: de chauffeur sloot de rit niet zelf af. Het systeem sloot hem om 20:00, C&C om 16:30, of 10 minuten na de laatste registratie, of de dispatch zette de eindtijd achteraf recht.
  Dit telt enkel voor de chauffeur.
- Ritten die de dispatch zelf aanmaakte of achteraf invoerde, tellen niet mee voor afsluiten en open stops.
  Het aantal ritten bij "niet zelf afgesloten" is dus het aantal eigen ritten. Dat kan lager zijn dan het totaal van de chauffeur.
- Klachten = klacht- en schadedossiers over ritten in de periode, plus dossiers die in de periode binnenkwamen over oudere ritten. Het verbeterpunt volgt uit trefwoorden in de klacht. Eerst wat in de kern van de klacht staat.
  Een dossier over onze eigen statistiekenmail is geen klacht.
- Voorvallen totaal = niet uitgepakt + stops niet in de app + ritten niet zelf afgesloten + te laat + klant afwezig zonder volledig bewijs + klachten + schade. Rood vanaf 15, oranje vanaf 8.
