# Eigen routeoptimalisatie op Railway

Drie diensten die samen routes berekenen voor het planningsdashboard in Lovable:

| Dienst | Wat het doet | Bereikbaar |
|---|---|---|
| `osrm` | Rijtijden en afstanden over het Belgische wegennet van OpenStreetMap | alleen via het private Railway-netwerk |
| `vroom` | Maakt een snelle eerste verdeling van de stops over de chauffeurs | alleen via het private Railway-netwerk |
| `routing-api` | Beveiligde toegang voor Lovable, wachtrij, voortgang en controle, en de eigen zoekmotor die de verdeling en de volgorde verbetert | publiek via HTTPS, met sleutel |

```
Excel → Lovable → Google Geocoding → Lovable Cloud
                                        │
                                        ▼  HTTPS + sleutel
                                   routing-api ──privé──► vroom ──privé──► osrm (kaart België op volume)
                                        │
                                        ▼
                     routes terug naar Lovable → kaart → controleren en goedkeuren → chauffeurs
```

Antwoordt Railway niet of loopt er iets mis, dan gebruikt Lovable zijn eigen interne optimalisatie.

## Mappen

| Map | Inhoud |
|---|---|
| `routing-api/` | Node.js-dienst zonder externe pakketten, met tests |
| `vroom/` | Officieel image `ghcr.io/vroom-project/vroom-docker:v1.15.0` met configuratie voor grote opdrachten |
| `osrm/` | Officieel image `ghcr.io/project-osrm/osrm-backend:v26.11.0-debian` met automatische kaartverwerking |
| `.railway/railway.ts` | Railway Infrastructure as Code voor de drie diensten |
| `docs/API.md` | De afspraken tussen Lovable en de routing-api |
| `scripts/` | Lokale test met Docker en een belastingstest |

## Getest

Lokaal met de echte images van VROOM en OSRM, op een kleine testkaart. Deze tijden zijn van alleen VROOM; de eigen zoekmotor rekent daarna nog zolang als het gekozen niveau toelaat:

| Opdracht | Rekentijd | Resultaat |
|---|---|---|
| 300 stops, 4 chauffeurs | 4 s | alles ingepland |
| 2.500 stops, 20 chauffeurs | 78 s | alles ingepland, 97 tot 142 stops per chauffeur |
| 5.000 stops, 40 chauffeurs | 135 s | alles ingepland |
| 10.000 stops, 80 chauffeurs | 272 s | alles ingepland |

Bij elke opdracht controleert de API dat elke stop precies één keer voorkomt. Na een herstart komt de kaart van het volume, zonder nieuwe download. De logs bevatten geen coördinaten of stop-id's.

Op Railway met de kaart van België liggen de rekentijden hoger, omdat de wegen langer zijn en het netwerk groter is. Reken voor 2.500 stops op enkele minuten.

## Wat je nodig hebt

- Een Railway-account. Het **Pro-plan** is aangeraden: OSRM heeft een volume van 20 GB nodig en bij de eerste kaartverwerking enkele GB geheugen.
- Railway moet je GitHub-repository kunnen lezen. Railway vraagt dat bij de eerste koppeling.
- De pull request met deze map is gemengd in `main`. Wil je eerst testen, kies dan in Railway de featurebranch.

> De repository is nu openbaar. De code bevat geen klant- of persoonsgegevens en geen sleutels, maar maak de repository liefst privé: GitHub > Settings > General > Danger Zone > Change visibility. Railway werkt ook met een privé-repository.

## Installatie via het Railway-dashboard

Reken op een halfuur werk en daarna 15 tot 40 minuten wachten tot de kaart van België verwerkt is.

### Stap 1. Project aanmaken

1. Ga naar railway.com en open je workspace.
2. Klik **New Project** > **Empty Project**.
3. Geef het project de naam `routeoptimalisatie`: **Settings** > **General** > **Project Name**.

### Stap 2. Dienst osrm

1. Klik in het project **Create** > **GitHub Repo** en kies `Mustique37/Mustique37`.
2. Open de nieuwe dienst > **Settings**:
   - **Service Name**: `osrm`
   - **Source** > **Root Directory**: `/railway-routing/osrm`
   - **Source** > **Branch**: `main`
   - **Build** > **Watch Paths**: `/railway-routing/osrm/**`
   - **Deploy** > **Regions**: **EU West, Amsterdam**, 1 replica
   - **Networking**: maak **geen** publiek domein aan
3. Volume toevoegen: rechtsklik op de dienst, of **Create** > **Volume**, koppel het aan `osrm` met mount path `/data`. Zet de grootte op 20 GB in de instellingen van het volume.
4. **Variables** > **Raw Editor**, plak:

   ```
   PORT=5000
   OSRM_PORT=5000
   OSRM_MAP_VERSION=2026-12
   OSRM_THREADS=4
   ```

5. Klik **Deploy**. In de logs zie je achtereenvolgens `kaart downloaden`, `controlesom in orde`, `wegennet extraheren`, `partitioneren en aanpassen` en ten slotte `routeserver start op poort 5000`.

### Stap 3. Dienst vroom

1. **Create** > **GitHub Repo** > dezelfde repository.
2. **Settings**:
   - **Service Name**: `vroom`
   - **Root Directory**: `/railway-routing/vroom`
   - **Branch**: `main`
   - **Watch Paths**: `/railway-routing/vroom/**`
   - **Regions**: **EU West, Amsterdam**
   - **Deploy** > **Healthcheck Path**: `/health`
   - **Networking**: **geen** publiek domein
3. **Variables** > **Raw Editor**:

   ```
   PORT=3000
   OSRM_HOST=${{osrm.RAILWAY_PRIVATE_DOMAIN}}
   OSRM_PORT=5000
   VROOM_THREADS=4
   VROOM_MAX_LOCATIONS=12000
   ```

4. **Deploy**. VROOM start ook als OSRM nog bezig is met de kaart.

### Stap 4. Sleutel maken

De routing-api en Lovable delen één geheime sleutel van 64 tekens. Maak die zelf aan, op één van deze manieren:

- **Wachtwoordbeheerder**: genereer een wachtwoord van 64 tekens met alleen letters en cijfers.
- **Terminal op Mac**: `openssl rand -hex 32`

Bewaar de sleutel niet in een document, mail of chat. Je hebt hem zo meteen twee keer nodig.

### Stap 5. Dienst routing-api

1. **Create** > **GitHub Repo** > dezelfde repository.
2. **Settings**:
   - **Service Name**: `routing-api`
   - **Root Directory**: `/railway-routing/routing-api`
   - **Branch**: `main`
   - **Watch Paths**: `/railway-routing/routing-api/**`
   - **Regions**: **EU West, Amsterdam**
   - **Healthcheck Path**: `/health`
3. **Variables** > **Raw Editor**:

   ```
   PORT=8080
   VROOM_HOST=${{vroom.RAILWAY_PRIVATE_DOMAIN}}
   VROOM_PORT=3000
   OSRM_HOST=${{osrm.RAILWAY_PRIVATE_DOMAIN}}
   OSRM_PORT=5000
   MAX_STOPS=15000
   CLUSTER_MAX_STOPS=800
   ```

4. Voeg daarna via **New Variable** de variabele `ROUTING_API_KEY` toe met de sleutel uit stap 4.
5. **Deploy**.
6. **Settings** > **Networking** > **Generate Domain**, poort `8080`. Je krijgt een adres zoals `https://routing-api-productie.up.railway.app`.

### Stap 6. Controleren

1. Open `https://<jouw-domein>/health` in de browser. Je ziet `{"status":"ok","version":"..."}`.
2. Alle andere adressen vragen de sleutel. Zonder sleutel krijg je `401`, dat is de bedoeling.
3. De volledige status van VROOM en OSRM bekijk je op de testpagina in Lovable, zie stap 7.

### Stap 7. Koppelen aan Lovable

1. Open het Lovable-project > **Project Settings** > **Secrets**.
2. Voeg toe:
   - `ROUTING_API_URL` = `https://<jouw-domein>` zonder schuine streep op het einde
   - `ROUTING_API_KEY` = dezelfde sleutel als in stap 4
3. Open in Lovable de pagina **Routing-status**. Daar test je de verbinding en zie je of VROOM en OSRM antwoorden.
4. Verzegel daarna in Railway de variabele `ROUTING_API_KEY`: menu met drie puntjes > **Seal**. Daarna kan niemand de waarde nog lezen, ook niet in het dashboard.

## Installatie met Infrastructure as Code

Voor wie met de Railway CLI werkt. Railway CLI 5.42.1 of nieuwer is nodig.

```bash
cd railway-routing
npm install
railway login
railway link          # kies het lege project routeoptimalisatie
railway config plan   # toont wat er zal gebeuren
railway config apply
```

Daarna:

1. Maak in het dashboard het publieke domein van `routing-api` aan, poort `8080`. Gegenereerde domeinen staan niet in het configuratiebestand.
2. `ROUTING_API_KEY` wordt bij de eerste `apply` automatisch gegenereerd. Kopieer de waarde uit het dashboard naar Lovable, verzegel ze in Railway en vervang in `.railway/railway.ts` de generator door `preserve()`.

Het oude `railway.json` wordt niet gebruikt: Railway vervangt het door dit TypeScript-bestand.

## Variabelen

### routing-api

| Variabele | Standaard | Uitleg |
|---|---|---|
| `ROUTING_API_KEY` | geen, verplicht | Minstens 32 tekens. Dezelfde waarde staat in Lovable |
| `PORT` | 8080 | Poort van de API |
| `VROOM_HOST`, `VROOM_PORT` | `vroom.railway.internal`, 3000 | Privé-adres van VROOM. `VROOM_URL` mag ook, als volledige URL |
| `OSRM_HOST`, `OSRM_PORT` | `osrm.railway.internal`, 5000 | Privé-adres van OSRM. `OSRM_URL` mag ook |
| `MAX_STOPS` | 15000 | Maximum aantal stops per opdracht |
| `MAX_VEHICLES` | 500 | Maximum aantal chauffeurs per opdracht |
| `CLUSTER_MAX_STOPS` | 800 | Grote opdrachten worden in geografische deelgebieden van hoogstens zoveel stops verdeeld |
| `MAX_CONCURRENT_JOBS` | 1 | Opdrachten die tegelijk rekenen. De rest wacht in de rij |
| `VROOM_EXPLORATION` | 3 | Zoekdiepte 0 tot 5 |
| `SEARCH_ENABLED` | 1 | `0` zet de eigen zoekmotor uit; dan rekent alleen VROOM |
| `SEARCH_THREADS` | hoogstens 8 | Rekenkernen van de eigen zoekmotor. Standaard het aantal kernen van de dienst, met een maximum van 8 |
| `SEARCH_MAX_STOPS` | 3500 | Grotere deelgebieden rekent alleen VROOM uit |
| `VROOM_TIMEOUT_MS` | 900000 | Maximale wachttijd op VROOM per berekening. Komt er bij de snelle start na 8 minuten geen antwoord, dan begint de zoekmotor van nul |
| `JOB_TTL_HOURS` | 24 | Hoe lang een resultaat bewaard blijft |
| `ALLOWED_BOUNDS` | `2.3,49.4,6.5,51.6` | Toegelaten gebied: België met een rand |
| `MAX_BODY_MB` | 20 | Maximale grootte van een opdracht |
| `DEFAULT_SERVICE_S` | 120 | Standaard stoptijd in seconden |
| `LOG_LEVEL` | info | `debug` toont ook elke aanvraag, zonder persoonsgegevens |

### vroom

| Variabele | Standaard | Uitleg |
|---|---|---|
| `PORT` | 3000 | Moet gelijk zijn aan `VROOM_PORT` bij de routing-api |
| `OSRM_HOST`, `OSRM_PORT` | `osrm.railway.internal`, 5000 | Privé-adres van OSRM |
| `VROOM_THREADS` | 4 | Rekenkernen per opdracht |
| `VROOM_EXPLORE` | 3 | Standaard zoekdiepte |
| `VROOM_MAX_LOCATIONS` | 12000 | Standaard laat VROOM 1.000 locaties toe; hier verhoogd |
| `VROOM_MAX_VEHICLES` | 500 | Standaard 200; hier verhoogd |
| `VROOM_TIMEOUT_MS` | 900000 | Maximale rekentijd |
| `VROOM_BODY_LIMIT` | 300mb | Maximale grootte van een opdracht. Een eigen afstandstabel voor 2.000 stops is ongeveer 60 MB |

### osrm

| Variabele | Standaard | Uitleg |
|---|---|---|
| `OSRM_MAP_VERSION` | initial | Naam van de kaartversie. Verander ze om een nieuwe kaart te laden |
| `OSRM_PBF_URL` | Geofabrik België | Bron van de kaart |
| `OSRM_ALGORITHM` | mld | `mld` of `ch` |
| `OSRM_PORT` | 5000 | Poort van OSRM |
| `OSRM_THREADS` | 4 | Rekenkernen |
| `OSRM_MAX_TABLE_SIZE` | 10000 | Standaard 100. Verhoogd voor grote afstandstabellen |
| `OSRM_MAX_VIAROUTE_SIZE` | 5000 | Standaard 500. Maximum aantal punten in één route |
| `OSRM_KEEP_VERSIONS` | 1 | Aantal oude kaartversies dat bewaard blijft om terug te keren |
| `OSRM_VERIFY_MD5` | true | Controleert de download met de controlesom van Geofabrik |
| `OSRM_MIN_FREE_GB` | 4 | Waarschuwt in de logs als het volume bijna vol is |

## Kaart bijwerken

OpenStreetMap verandert elke dag. Werk de kaart bijvoorbeeld één keer per maand bij:

1. Railway > `osrm` > **Variables** > zet `OSRM_MAP_VERSION` op een nieuwe naam, bijvoorbeeld `2027-01`.
2. Railway herstart de dienst. De oude kaart blijft antwoorden terwijl de nieuwe wordt gedownload en verwerkt.
3. Is de nieuwe kaart klaar, dan schakelt OSRM over. In de logs staat `kaart klaar en actief, versie 2027-01`.
4. Mislukt de verwerking, dan blijft de oude kaart actief en staat de fout in de logs.

Terugkeren naar de vorige kaart: zet `OSRM_MAP_VERSION` terug op de vorige naam. Die versie staat nog op het volume.

Een slot op het volume voorkomt dat twee processen tegelijk een kaart verwerken.

## Beveiliging

- Alleen `routing-api` heeft een publiek domein. VROOM en OSRM hebben er geen en zijn alleen bereikbaar via `*.railway.internal`.
- Elke aanvraag behalve `/health` vraagt de sleutel. De vergelijking gebeurt in constante tijd. Na 20 foutieve pogingen per minuut volgt een blokkering van een minuut.
- Lovable roept de API alleen aan vanuit een serverfunctie. De sleutel komt nooit in de browser.
- De API ontvangt alleen coördinaten, aantallen en interne id's. Geen namen, adressen, telefoonnummers of barcodes.
- De logs bevatten alleen aantallen, duur en foutcodes.
- Resultaten worden na 24 uur gewist.
- De routing-api draait niet als root.
- Sleutel vervangen: maak een nieuwe sleutel, zet ze eerst in Railway, daarna in Lovable. Tussen beide stappen valt Lovable terug op de interne optimalisatie.

## Dubbele berekeningen

Dient Lovable twee keer dezelfde opdracht in, dan krijgt het de lopende of klare opdracht terug in plaats van een nieuwe berekening. Dat gebeurt op basis van de inhoud, of met de header `Idempotency-Key`. Mislukte of geannuleerde opdrachten worden niet hergebruikt.

## Opdrachten bewaren na een herstart

Standaard bewaart de routing-api opdrachten op de schijf van de container. Na een nieuwe deploy zijn ze weg en geeft de API `404`: Lovable dient de opdracht dan opnieuw in.

Wil je ze bewaren over een deploy heen, koppel dan een klein volume van 1 GB aan `routing-api` op `/data` en zet `RAILWAY_RUN_UID=0`. Een opdracht die liep toen de dienst stopte, staat daarna op `cancelled`, of na een crash op `failed` met code `interrupted`.

## Kosten

Railway rekent per minuut verbruik: 10 dollar per GB geheugen per maand, 20 dollar per vCPU per maand, 0,05 dollar per GB uitgaand verkeer en een klein bedrag per GB volume. Geschat voor dit project:

| Onderdeel | Schatting per maand |
|---|---|
| OSRM in rust, kaart van België in het geheugen | 15 à 20 dollar |
| VROOM en routing-api in rust | 2 à 3 dollar |
| Rekenwerk, enkele minuten per dag | minder dan 1 dollar |
| Volume van 20 GB | enkele dollars |
| **Totaal** | **ongeveer 20 à 30 dollar** |

Het Pro-plan kost 20 dollar per maand en dat bedrag geldt ook als verbruikstegoed. De schatting is gemaakt zonder meting op Railway: kijk na een week naar **Usage** en zet een gebruikslimiet in **Workspace Settings**. Er zijn geen kosten per adres of per route.

## Problemen oplossen

| Wat je ziet | Oorzaak en oplossing |
|---|---|
| OSRM staat op rood in de statuspagina, kort na de eerste deploy | Normaal: de kaart wordt verwerkt. Volg de logs van `osrm` |
| `osrm-extract mislukt` of de dienst stopt tijdens de verwerking | Te weinig geheugen. Controleer de limieten van je plan |
| `weinig vrije schijfruimte` of `No space left on device` | Volume te klein. Vergroot het naar 20 GB of meer |
| VROOM op rood, OSRM groen | Controleer `PORT=3000` bij `vroom` en `VROOM_PORT=3000` bij de routing-api |
| `401` in Lovable | `ROUTING_API_KEY` verschilt tussen Railway en Lovable |
| `429` | Te veel foutieve sleutels. Wacht een minuut |
| `failed` met `optimization_failed` | VROOM kon een deelgebied niet oplossen en de eigen zoekmotor kon het niet overnemen, bijvoorbeeld bij stops met een eigen tijdvenster. Lovable gebruikt de interne optimalisatie. Probeer met een ruimer werkvenster of meer chauffeurs |
| Healthcheck van `routing-api` mislukt | Controleer of `ROUTING_API_KEY` bestaat en minstens 32 tekens telt. Zonder sleutel start de dienst niet |

## Terugrollen

- **Code**: Railway > dienst > **Deployments** > een vorige deploy > **Redeploy**.
- **Kaart**: zet `OSRM_MAP_VERSION` terug op de vorige versie.
- **Alles uit**: haal in Lovable het secret `ROUTING_API_URL` weg of kies daar de interne optimalisatie. De planning werkt dan zoals vroeger.

## Lokaal testen

Unit tests van de routing-api, zonder Docker:

```bash
cd railway-routing/routing-api
npm test
```

Volledige test met de drie images en een kleine testkaart:

```bash
cd railway-routing
SCENARIOS="300:4 2500:20" scripts/e2e-local.sh <testkaart.osm.pbf> "<minLng,minLat,maxLng,maxLat>" "<depotLng,depotLat>"
```

Een scenario `2500:20:0.05` test ook een andere balans. Het script controleert ook de herstart van OSRM en de logs op persoonsgegevens.
