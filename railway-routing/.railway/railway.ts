// Railway Infrastructure as Code voor de routeoptimalisatie.
//
// Drie diensten in de Europese regio Amsterdam (europe-west4):
//   osrm         wegennet van België (OpenStreetMap), alleen privé bereikbaar, met permanent volume
//   vroom        routeoptimalisatie, alleen privé bereikbaar
//   routing-api  beveiligde API, de enige dienst met een publiek HTTPS-domein
//
// Gebruik vanuit de map railway-routing:
//   npm install
//   railway link            (kies het Railway-project)
//   railway config plan     (toont wat er zal veranderen)
//   railway config apply    (voert het uit)
// Het publieke domein van routing-api maak je daarna één keer aan in het dashboard
// (Settings > Networking > Generate Domain). Gegenereerde domeinen staan niet in dit bestand.

import { defineRailway, github, group, project, service, volume } from "railway/iac";

const REPO = "Mustique37/Mustique37";
// Deploy vanaf main zodra de pull request gemengd is. Wil je eerst testen,
// zet hier tijdelijk de naam van de featurebranch.
const BRANCH = "main";
const REGION = "europe-west4";
const ROOT = "railway-routing";

export default defineRailway(() => {
  // België verwerkt met MLD neemt enkele GB in. Tijdens een kaartupdate staan de oude
  // en de nieuwe versie even naast elkaar, vandaar 20 GB.
  const osrmData = volume("osrm-data", { region: REGION, sizeMB: 20_480 });

  const osrm = service("osrm", {
    source: github(REPO, { branch: BRANCH, rootDirectory: `${ROOT}/osrm` }),
    build: { builder: "DOCKERFILE", watchPatterns: [`/${ROOT}/osrm/**`] },
    // Geen Railway-healthcheck: de eerste start downloadt en verwerkt de kaart en duurt
    // langer dan de healthcheck toelaat. De routing-api toont de status van OSRM.
    replicas: { [REGION]: 1 },
    volumeMounts: { "/data": osrmData },
    env: {
      PORT: "5000",
      OSRM_PORT: "5000",
      OSRM_PBF_URL: "https://download.geofabrik.de/europe/belgium-latest.osm.pbf",
      OSRM_ALGORITHM: "mld",
      OSRM_THREADS: "4",
      OSRM_MAX_TABLE_SIZE: "10000",
      OSRM_MAX_VIAROUTE_SIZE: "5000",
      // Verander deze waarde om een nieuwe kaart te laden. De oude blijft antwoorden
      // tot de nieuwe klaar is.
      OSRM_MAP_VERSION: "2026-12",
      OSRM_KEEP_VERSIONS: "1",
    },
  });

  const vroom = service("vroom", {
    source: github(REPO, { branch: BRANCH, rootDirectory: `${ROOT}/vroom` }),
    build: { builder: "DOCKERFILE", watchPatterns: [`/${ROOT}/vroom/**`] },
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { [REGION]: 1 },
    env: {
      PORT: "3000",
      OSRM_HOST: osrm.env.RAILWAY_PRIVATE_DOMAIN,
      OSRM_PORT: "5000",
      VROOM_THREADS: "4",
      VROOM_EXPLORE: "3",
      VROOM_MAX_LOCATIONS: "12000",
      VROOM_MAX_VEHICLES: "500",
      VROOM_TIMEOUT_MS: "900000",
      VROOM_BODY_LIMIT: "300mb",
    },
  });

  const api = service("routing-api", {
    source: github(REPO, { branch: BRANCH, rootDirectory: `${ROOT}/routing-api` }),
    build: { builder: "DOCKERFILE", watchPatterns: [`/${ROOT}/routing-api/**`] },
    healthcheck: "/health",
    healthcheckTimeout: 60,
    replicas: { [REGION]: 1 },
    env: {
      PORT: "8080",
      // Eén keer gegenereerd per omgeving: 64 letters en cijfers. Kopieer de waarde uit het
      // dashboard naar het Lovable-secret ROUTING_API_KEY. Verzegel ze daarna in het dashboard
      // (menu met drie puntjes > Seal) en vervang deze regel door: ROUTING_API_KEY: preserve(),
      ROUTING_API_KEY: {
        generator: '${{secret(64, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}}',
      },
      VROOM_HOST: vroom.env.RAILWAY_PRIVATE_DOMAIN,
      VROOM_PORT: "3000",
      OSRM_HOST: osrm.env.RAILWAY_PRIVATE_DOMAIN,
      OSRM_PORT: "5000",
      MAX_CONCURRENT_JOBS: "1",
      MAX_STOPS: "15000",
      MAX_VEHICLES: "500",
      CLUSTER_MAX_STOPS: "800",
      VROOM_EXPLORATION: "3",
      VROOM_TIMEOUT_MS: "900000",
      JOB_TTL_HOURS: "24",
      ALLOWED_BOUNDS: "2.3,49.4,6.5,51.6",
      LOG_LEVEL: "info",
    },
  });

  return project("routeoptimalisatie", {
    resources: [group("Routing", [api, vroom, osrm, osrmData])],
  });
});
