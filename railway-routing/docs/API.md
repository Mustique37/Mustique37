# Routing API

De routing-api is de enige publieke dienst. Ze praat via het private Railway-netwerk met VROOM en OSRM. Alle antwoorden zijn JSON.

## Toegang

- Basis-URL: het publieke Railway-domein van de dienst `routing-api`, bijvoorbeeld `https://routing-api-productie.up.railway.app`. In Lovable is dat het secret `ROUTING_API_URL`.
- Sleutel: het secret `ROUTING_API_KEY`, minstens 32 tekens.
- Stuur de sleutel mee als `Authorization: Bearer <sleutel>` of als `X-API-Key: <sleutel>`.
- Na 20 foutieve pogingen binnen een minuut vanaf hetzelfde IP-adres volgt een minuut lang `429`.
- Roep de API alleen aan vanuit een serverfunctie, nooit vanuit de browser: de sleutel mag niet in de webapp terechtkomen.

## Overzicht

| Methode | Pad | Sleutel | Doel |
|---|---|---|---|
| GET | `/health` | nee | Leeft de dienst? Altijd `{"status":"ok","version":"1.2.0"}`, zonder andere details |
| GET | `/v1/status` | ja | Status van de API, VROOM en OSRM, met de limieten |
| POST | `/v1/optimize` | ja | Nieuwe optimalisatie starten, asynchroon |
| GET | `/v1/jobs/{jobId}` | ja | Voortgang en resultaat van een opdracht |
| DELETE | `/v1/jobs/{jobId}` | ja | Opdracht annuleren |
| POST | `/v1/route` | ja | Wegafstand en rijtijd langs een vaste volgorde van punten |

## GET /v1/status

```json
{
  "api": { "ok": true, "version": "1.2.0", "uptimeS": 3600,
           "jobs": { "queued": 0, "running": 1, "stored": 4, "persistent": true } },
  "vroom": { "ok": true, "latencyMs": 12, "error": null },
  "osrm": { "ok": true, "latencyMs": 8, "error": null, "dataVersion": "..." },
  "limits": { "maxStops": 15000, "maxVehicles": 500, "clusterMaxStops": 800, "maxConcurrentJobs": 1 },
  "search": { "enabled": true, "threads": 8, "maxStops": 3500 }
}
```

`ok: false` bij VROOM of OSRM betekent dat die dienst niet antwoordt. Tijdens de eerste start van OSRM is dat normaal: de kaart van België wordt dan gedownload en verwerkt.

## POST /v1/optimize

Start een berekening en antwoordt meteen. Daarna vraag je de voortgang op met `GET /v1/jobs/{jobId}`.

Stuur alleen coördinaten, aantallen en een eigen id per stop. Namen, adressen, telefoonnummers of barcodes zijn niet nodig en horen niet in de opdracht.

### Opdracht

```json
{
  "depot": { "lat": 50.8466, "lng": 4.3517 },
  "end": "depot",
  "vehicles": { "count": 20 },
  "stops": [
    { "id": "a1b2c3", "lat": 50.9, "lng": 4.1, "parcels": 2 },
    { "id": "d4e5f6", "lat": 51.0, "lng": 3.9, "parcels": 1, "serviceS": 180,
      "timeWindow": { "start": "09:00", "end": "12:00" } }
  ],
  "options": {
    "mode": "all_vehicles",
    "shiftStart": "08:00",
    "shiftEnd": "21:00",
    "maxDistanceKm": 500,
    "maxDrivingTimeS": 36000,
    "defaultServiceS": 120,
    "extraParcelS": 20,
    "balanceTolerance": 0.1,
    "explorationLevel": 3,
    "includeGeometry": false
  }
}
```

| Veld | Verplicht | Uitleg |
|---|---|---|
| `depot` | ja | Vertrekpunt, `lat` en `lng` |
| `end` | nee | `depot` (standaard) of `last_stop`: de route eindigt bij de laatste stop |
| `vehicles.count` | ja, of een lijst | Aantal chauffeurs. Elke route krijgt een id `route-01`, `route-02` ... |
| `vehicles` als lijst | nee | Per wagen: `id`, `start`, `shiftStart`, `shiftEnd`, `capacity` |
| `stops[].id` | ja | Eigen unieke id, 1 tot 100 tekens. Gebruik een interne sleutel, geen naam of adres |
| `stops[].lat`, `lng` | ja | Coördinaten binnen het toegelaten gebied (België en de rand) |
| `stops[].parcels` | nee | Aantal pakjes, standaard 1 |
| `stops[].serviceS` | nee | Stoptijd in seconden. Standaard `defaultServiceS` plus `extraParcelS` per extra pakje |
| `stops[].timeWindow` | nee | Tijdvenster `{ "start": "UU:MM", "end": "UU:MM" }` |
| `stops[].group` | nee | Groep voor de strategie `groups`, bijvoorbeeld de provincie. Tekst van 1 tot 60 tekens, geen persoonsgegevens |
| `options.mode` | nee | `all_vehicles`: alle chauffeurs krijgen werk, zolang er niet minder stops dan wagens zijn. `max_vehicles`: hoogstens dit aantal, zo weinig mogelijk wagens. Geef in die modus genoeg wagens om alles in te plannen: de API gebruikt er zo weinig mogelijk |
| `options.shiftStart`, `shiftEnd` | nee | Werkvenster, standaard 08:00 tot 21:00 |
| `options.maxDistanceKm` | nee | Maximum aantal km per wagen over de weg, bijvoorbeeld 500 |
| `options.maxFirstToLastKm` | nee | Maximum aantal km van de eerste tot de laatste stop, bijvoorbeeld 193. De rit van en naar het vertrekpunt telt niet mee voor deze grens, maar de rijtijd ervan telt wel mee in het werkvenster. Met deze optie geldt `maxDistanceKm` niet |
| `options.strategy` | nee | `global` (standaard): alle stops samen. `regions`: eerst één regio per wagen, daarna de beste rit per regio. `groups`: routes blijven binnen de `group` van de stops, bijvoorbeeld per provincie, met minstens één wagen per groep |
| `options.maxDrivingTimeS` | nee | Maximale rijtijd per wagen in seconden, zonder stoptijd |
| `options.balanceTolerance` | nee | Gewenste afwijking van de gemiddelde **werktijd** per route bij `all_vehicles`: rijden plus leveren, niet het aantal stops. Een rit met weinig stops ver weg kan even lang duren als een rit met veel stops dichtbij. Standaard 0,1: elke rit tussen 10 procent onder en 10 procent boven het gemiddelde. Meer speling geeft minder km. Een chauffeur krijgt liefst minstens een halve gemiddelde dag, ook bij meer dan 0,5. Kan een wagen minder aan, door een kortere werkdag of minder laadruimte dan de andere, dan verdelen de andere wagens de rest gelijk. `null` = geen bovengrens. De balans is een voorkeur: er blijft nooit een stop over door de balans. Een ingevuld `maxStopsPerRoute` blijft wel een harde grens |
| `options.balanceServiceS` | nee | Voor de verdeling telt elke stop minstens zoveel seconden, ook als `serviceS` korter of 0 is. Standaard 300. De aankomsttijden volgen altijd `serviceS` |
| `options.explorationLevel` | nee | 0 tot 5. Hoger zoekt langer naar kortere routes. De eigen zoekmotor rekent dan bij 550 stops ongeveer 20 seconden (0 tot 2), 60 seconden (3 en 4) of 165 seconden (5), en nooit langer dan 5 minuten voor de hele opdracht |
| `options.searchTimeS` | nee | Zelf gekozen rekentijd van de eigen zoekmotor voor de hele opdracht, 0 tot 600 seconden. `0` = alleen VROOM |
| `options.timeLimitS` | nee | Maximale rekentijd van VROOM per deelgebied in seconden |
| `options.clusterMaxStops` | nee | Maximum aantal stops per geografisch deelgebied, standaard 800 |
| `options.maxStopsPerRoute` | nee | Harde grens op het aantal stops per route. Stops die nergens meer passen, komen in `unassigned` |
| `options.vehicleCapacity` | nee | Maximum aantal pakjes per wagen |
| `options.includeGeometry` | nee | `true` geeft per route de weglijn mee als lijst `[lng, lat]` |
| `options.costMode` | nee | `time` (standaard): zo weinig mogelijk uren. `distance`: zo weinig mogelijk km, dus zo weinig mogelijk brandstof. Met `mode: "max_vehicles"` telt eerst het aantal wagens, daarna de km of de uren |
| `options.countDepotKm` | nee | `false`: de km van het vertrekpunt naar de eerste stop en van de laatste stop terug tellen niet mee voor `maxDistanceKm` en niet in `countedDistanceM`. Hoe zwaar ze wegen in de volgorde regelt `depotKmWeight`. De rijtijd ervan telt wel mee in het werkvenster. Standaard `true` |
| `options.depotKmWeight` | nee | Alleen bij `costMode: "distance"` met `countDepotKm: false`: hoe zwaar de km van het depot naar de eerste stop (en terug) wegen bij het kiezen van de volgorde en de verdeling. Standaard `1`: volledig, zoals de brandstof die ze kosten, zodat een rit dicht bij het depot begint. `0` = niet meewegen (dan is elke eerste stop even goed). De km-grenzen en `countedDistanceM` tellen ze nooit mee. |
| `options.earlyStart` | nee | Vroege start voor verre ritten, hoogstens 4 regels, bijvoorbeeld `[{ "start": "05:00", "minDriveMinutes": 120 }, { "start": "06:00", "minDriveMinutes": 60 }]`. Een rit waarvan de eerste stop minstens zoveel minuten rijden van het depot ligt, mag vanaf dat uur vertrekken. Andere ritten vertrekken op `shiftStart`. Elk uur moet voor `shiftStart` liggen. Werkt alleen als alle wagens op hetzelfde uur en vanaf hetzelfde punt vertrekken |
| `options.firstDeliveryAt` | nee | Geen levering voor dit uur, `UU:MM`. Standaard `shiftStart` zodra `earlyStart` gebruikt wordt |
| `options.maxRouteDurationS` | nee | Hoogstens zoveel seconden per rit, gemeten vanaf het echte vertrek, bijvoorbeeld 43200 voor 12 uur. Een rit die om 05:00 vertrekt, is dan uiterlijk om 17:00 klaar |

Voorbeeld voor zo weinig mogelijk brandstof, zonder terugrit en met vroege start voor verre ritten:

```json
{
  "end": "last_stop",
  "options": {
    "costMode": "distance", "countDepotKm": false,
    "shiftStart": "07:00", "shiftEnd": "21:00",
    "earlyStart": [{ "start": "05:00", "minDriveMinutes": 120 }, { "start": "06:00", "minDriveMinutes": 60 }],
    "maxRouteDurationS": 43200,
    "explorationLevel": 5, "timeLimitS": 900, "clusterMaxStops": 5000
  }
}
```

Met `clusterMaxStops` tot 5000 rekent de API alle stops in één geheel, wat de kortste routes geeft. Reken met ongeveer 3 tot 15 minuten voor 2.000 stops, afhankelijk van `explorationLevel` en `timeLimitS`.

### Hoe de routes berekend worden

1. OSRM geeft de rijtijd en de wegafstand tussen alle punten.
2. VROOM maakt in enkele seconden een eerste oplossing. Antwoordt VROOM niet, dan begint de eigen zoekmotor van nul.
3. De eigen zoekmotor verbetert die: hij haalt telkens een tiental stops uit naburige ritten en zet ze terug op de beste plaats, met meerdere rekenkernen tegelijk. Hij werkt in deze volgorde:
   - **Iedereen mee.** Elke stop krijgt een rit binnen alle grenzen. Is de dag daarvoor te krap, dan zoekt hij de planning met de meeste stops. De rest staat in `unassigned`.
   - **Minder ritten**, alleen bij `mode: "max_vehicles"`. Hij laat telkens een rit weg, zolang elke stop een plaats houdt.
   - **Korter.** Zo weinig mogelijk km of uren, met een eerlijke verdeling van de werktijd. Daarna krijgt elke rit apart zijn kortste volgorde: een lichte rit rijdt nooit om, alleen om aan genoeg uren te komen.
4. De API kijkt het resultaat na op de tabellen zelf: elke stop één keer, elke grens gehaald, elke aankomsttijd correct. Klopt er iets niet, dan rekent VROOM het volledig uit. Plande VROOM in stap 2 binnen de grenzen meer stops in, dan rekent VROOM ook volledig en telt de planning met de meeste stops.
5. Geldt er een km-grens, dan meet de API elke rit na op de echte weg, ook als alleen VROOM rekende. Komt een rit er net boven, dan rekent hij verder met de juiste km. Helpt dat niet, dan gaan de laatste stops van die rit naar `unassigned`.

De zoekmotor wordt overgeslagen bij minder dan 3 stops, bij stops met een eigen `timeWindow`, bij wagens met een verschillend vertrekuur of vertrekpunt samen met `firstDeliveryAt`, en bij deelgebieden groter dan `SEARCH_MAX_STOPS`. Dan werkt de API zoals voordien, met alleen VROOM: `balanceTolerance` begrenst dan het aantal stops per rit en `summary.balanceRelaxed` telt de deelgebieden waar die grens losgelaten werd om alle stops in te plannen.

Optioneel: de header `Idempotency-Key: <tekst>`. Twee keer dezelfde sleutel geeft dezelfde opdracht terug. Zonder sleutel herkent de API een identieke opdracht aan de inhoud.

### Antwoord

`202` voor een nieuwe opdracht, `200` als dezelfde opdracht al liep of klaar was (`"deduplicated": true`).

```json
{
  "jobId": "6ff7e2d7-528e-4d51-b43d-87e122f90160",
  "status": "queued",
  "createdAt": "2026-12-21T17:40:43.523Z",
  "startedAt": null,
  "finishedAt": null,
  "queuePosition": 1,
  "counts": { "stops": 2500, "vehicles": 20 },
  "progress": { "phase": "wachtrij", "percent": 0 },
  "result": null,
  "error": null,
  "deduplicated": false
}
```

## GET /v1/jobs/{jobId}

Vraag elke 2 tot 5 seconden op tot `status` gelijk is aan `done`, `failed` of `cancelled`.

| `status` | Betekenis |
|---|---|
| `queued` | Wacht op zijn beurt. `queuePosition` geeft de plaats |
| `running` | Wordt berekend. `progress` zegt hoever, zie hieronder |
| `done` | Klaar, `result` is ingevuld |
| `failed` | Mislukt, `error.code` en `error.message` zeggen waarom |
| `cancelled` | Geannuleerd |

### Voortgang

```json
{ "phase": "optimalisatie", "message": "Ritten verbeteren, nu 4.500 km", "percent": 62, "remainingS": 97, "done": 0, "total": 1 }
```

- `percent` is het deel van de rekentijd dat voorbij is, van 0 tot 99 en 100 als de planning klaar is. De API berekent het bij elke aanvraag opnieuw, dus het loopt ook door tijdens een stap die zelf niets meldt. Het gaat nooit achteruit.
- `remainingS` is het aantal seconden dat het naar verwachting nog duurt. Het is een schatting: de zoektijd ligt vast, de tijd voor de afstanden en de eerste ritten hangt af van het aantal stops en van de server.
- `message` is een volledige tekst voor de gebruiker. `phase` is `clustering`, `optimalisatie`, `afstanden` of `klaar`.

Een opdracht blijft 24 uur bewaard. Daarna, of na een herstart zonder volume, geeft de API `404`: dien de opdracht dan opnieuw in. Stopt de dienst gewoon tijdens de berekening, zoals bij een nieuwe versie, dan staat de opdracht daarna op `cancelled`. Na een crash is dat `failed` met code `interrupted`. Ook dat blijft alleen bewaard met een volume.

### Resultaat

```json
{
  "summary": {
    "engine": "vroom+search", "searchMs": 300000, "searchIterations": 41000000,
    "shortestRouteS": 25100, "longestRouteS": 29800,
    "stops": 2500, "assigned": 2500, "unassigned": 0, "parcels": 3740,
    "vehiclesAvailable": 20, "vehiclesUsed": 20, "clusters": 4,
    "distanceM": 2836000, "countedDistanceM": 2836000, "firstToLastM": 2219000,
    "drivingS": 182000, "serviceS": 360000,
    "earliestStartTime": "08:00", "latestEndTime": "16:17", "computeMs": 402000
  },
  "routes": [
    {
      "vehicleId": "route-01",
      "stopCount": 125, "parcelCount": 190,
      "distanceM": 141800, "drivingS": 9100, "serviceS": 18100, "durationS": 27200,
      "startTime": "08:00", "endTime": "15:33",
      "countedDistanceM": 141800, "depotToFirstM": 22000, "depotToFirstS": 1500,
      "firstToLastM": 98000, "firstToLastS": 6300, "lastToEndM": 21800,
      "stops": [
        { "id": "a1b2c3", "parcels": 2, "arrivalS": 30120, "eta": "08:22",
          "legDistanceM": 22000, "cumulativeDistanceM": 22000 }
      ],
      "geometry": null
    }
  ],
  "unassigned": [ { "id": "x9", "reason": "Niet inplanbaar binnen de grenzen van tijd, capaciteit of aantal stops" } ]
}
```

- `distanceM` is de totale afstand van de route, inclusief de rit van en naar het depot.
- `firstToLastM` is de afstand van stop 1 tot de laatste stop.
- `countedDistanceM` zijn de km die meetellen: gelijk aan `distanceM`, of aan `firstToLastM` met `countDepotKm: false`.
- `startTime` is het vertrek in het depot, zo laat als mogelijk: wie op een tijdvenster moet wachten, wacht in het depot en niet bij de klant. `endTime` is het einde van de laatste levering, of de aankomst in het depot met `end: "depot"`.
- `stops` staat in de volgorde waarin de chauffeur rijdt. `eta` is het geplande aankomstuur. `arrivalS` is hetzelfde uur in seconden vanaf middernacht.
- `engine` is `vroom+search` als de eigen zoekmotor minstens één deelgebied verbeterde, anders `vroom`. `shortestRouteS` en `longestRouteS` zijn de kortste en de langste werkduur van alle routes.
- Elke stop uit de opdracht staat precies één keer in een route of in `unassigned`. De API controleert dat voor ze antwoordt.

## DELETE /v1/jobs/{jobId}

`202` met `{"status":"cancelling"}` als de opdracht nog wacht of loopt. `409` als ze al klaar is.

## POST /v1/route

Wegafstand en rijtijd langs punten in een vaste volgorde, zonder te optimaliseren. Handig na een manuele aanpassing van de volgorde.

```json
{ "points": [ { "lat": 50.8466, "lng": 4.3517 }, { "lat": 50.9, "lng": 4.1 } ], "includeGeometry": false }
```

Antwoord: `{ "distanceM": 23100, "durationS": 1500, "drivingS": 1500, "legs": [ { "distanceM": 23100, "durationS": 1500 } ], "geometry": null }`. `drivingS` is dezelfde rijtijd als `durationS`, onder de naam die ook in de routes van `/v1/optimize` staat.

Met `includeGeometry: true` komt de weglijn mee als lijst `[lng, lat]`. Standaard is dat een vereenvoudigde lijn, genoeg voor een overzicht. Met `"geometryDetail": "full"` volgt ze elke bocht, hoogstens 5 meter naast de weg, voor een kaart waarop iemand kan inzoomen. Dat kan met hoogstens 500 punten per vraag.

## Fouten

Altijd `{ "error": { "code": "...", "message": "..." } }`.

| HTTP | `code` | Wat doen |
|---|---|---|
| 400 | `invalid_request`, `invalid_json` | Opdracht verbeteren, de melding zegt welk veld |
| 401 | `unauthorized` | Sleutel controleren |
| 404 | `not_found` | Opdracht verlopen of onbekend: opnieuw indienen |
| 409 | `not_cancellable` | Opdracht is al klaar |
| 413 | `payload_too_large` | Opdracht te groot, standaard 20 MB |
| 429 | `too_many_attempts` | Een minuut wachten |
| 502 | `upstream_error`, `upstream_timeout`, `upstream_unreachable` | OSRM antwoordt niet of gaf een fout. Interne optimalisatie gebruiken |
| 500 | `internal_error` | Interne optimalisatie gebruiken en de logs van Railway bekijken |

Een opdracht met `status: "failed"` heeft dezelfde vorm in `error`. Mogelijke codes:

| `error.code` | Betekenis |
|---|---|
| `optimization_failed` | VROOM kon een deelgebied niet oplossen en de eigen zoekmotor kon het niet overnemen |
| `upstream_timeout`, `upstream_unreachable`, `upstream_error` | VROOM of OSRM antwoordde niet op tijd of niet correct |
| `accounting_error` | De eindcontrole vond een ontbrekende of dubbele stop. Het resultaat wordt dan niet vrijgegeven |
| `interrupted` | De dienst viel uit tijdens de berekening |
| `internal_error` | Onverwachte fout |

Bij een 5xx, een time-out, een niet bereikbare API of een mislukte opdracht valt Lovable terug op de interne optimalisatie.

## Privacy

- De API bewaart alleen coördinaten, aantallen en de id's die je zelf meestuurt, en dat hoogstens 24 uur.
- De logs bevatten geen coördinaten, adressen, namen of stop-id's, alleen aantallen, duur en foutcodes.
- VROOM krijgt alleen coördinaten en volgnummers.
