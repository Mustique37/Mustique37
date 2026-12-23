#!/usr/bin/env bash
# Lokale test van de drie diensten met Docker, met een kleine testkaart in plaats van België.
# Gebruik: scripts/e2e-local.sh <pad-naar-test.osm.pbf> <bbox minLng,minLat,maxLng,maxLat> <depot lng,lat>
set -Eeuo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PBF="${1:?pad naar een .osm.pbf testbestand}"
BBOX="${2:?bbox}"
DEPOT="${3:?depot}"
KEY="lokale-test-sleutel-$(date +%s)-0123456789abcdef"
NET=ic-routing-test
WORK="$(mktemp -d)"
trap 'docker rm -f ic-osrm ic-vroom ic-api >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

docker build -q -t ic-osrm "$HERE/osrm" >/dev/null
docker build -q -t ic-vroom "$HERE/vroom" >/dev/null
docker build -q -t ic-api "$HERE/routing-api" >/dev/null
docker network create $NET >/dev/null

mkdir -p "$WORK/data" "$WORK/testdata"
cp "$PBF" "$WORK/testdata/map.osm.pbf"

docker run -d --name ic-osrm --network $NET -v "$WORK/data:/data" -v "$WORK/testdata:/testdata:ro" \
  -e OSRM_PBF_URL=file:///testdata/map.osm.pbf -e OSRM_MAP_VERSION=test-1 -p 5000:5000 ic-osrm >/dev/null
for i in $(seq 1 120); do
  curl -sf "http://127.0.0.1:5000/nearest/v1/driving/${DEPOT}" >/dev/null && break
  sleep 2
done
curl -sf "http://127.0.0.1:5000/nearest/v1/driving/${DEPOT}" >/dev/null || { docker logs ic-osrm | tail -20; exit 1; }
echo "osrm klaar"

docker run -d --name ic-vroom --network $NET -e OSRM_HOST=ic-osrm -p 3000:3000 ic-vroom >/dev/null
for i in $(seq 1 60); do curl -sf http://127.0.0.1:3000/health >/dev/null && break; sleep 1; done
curl -sf http://127.0.0.1:3000/health >/dev/null || { docker logs ic-vroom | tail -20; exit 1; }
echo "vroom klaar"

docker run -d --name ic-api --network $NET -e ROUTING_API_KEY="$KEY" -e PORT=8080 \
  -e VROOM_URL=http://ic-vroom:3000 -e OSRM_URL=http://ic-osrm:5000 \
  -e ALLOWED_BOUNDS="$BBOX" -e STATUS_PROBE_COORD="$DEPOT" -e CLUSTER_MAX_STOPS="${CLUSTER_MAX_STOPS:-800}" \
  -p 8080:8080 ic-api >/dev/null
for i in $(seq 1 30); do curl -sf http://127.0.0.1:8080/health >/dev/null && break; sleep 1; done
echo "routing-api klaar"
curl -sf -H "Authorization: Bearer $KEY" http://127.0.0.1:8080/v1/status
echo
# Scenario: stops:wagens of stops:wagens:balans (balans = toegestane afwijking van de gemiddelde werktijd per route).
for spec in ${SCENARIOS:-"300:4 2500:20"}; do
  IFS=: read -r n v b <<<"$spec"
  echo "== $n stops, $v wagens${b:+, balans $b}"
  BALANCE="${b:-}" node "$HERE/scripts/loadtest.mjs" http://127.0.0.1:8080 "$KEY" "$n" "$v" "$BBOX" "$DEPOT"
done
echo "== herstart osrm: de kaart moet van het volume komen, zonder nieuwe verwerking"
docker restart ic-osrm >/dev/null
for i in $(seq 1 60); do curl -sf "http://127.0.0.1:5000/nearest/v1/driving/${DEPOT}" >/dev/null && break; sleep 1; done
docker logs ic-osrm 2>&1 | grep '"service":"osrm"' | tail -2
if [ "$(docker logs ic-osrm 2>&1 | grep -c 'kaart downloaden')" -ne 1 ]; then echo "FOUT: de kaart werd opnieuw verwerkt"; exit 1; fi
echo "kaart kwam van het volume, geen tweede verwerking"
echo "== logs van de routing-api, controle op persoonsgegevens"
docker logs ic-api 2>&1 | tail -5
if docker logs ic-api 2>&1 | grep -E '"(lat|lng)"|synth-' >/dev/null; then echo "FOUT: coördinaten of id's in de logs"; exit 1; fi
echo "geen coördinaten of id's in de logs"
