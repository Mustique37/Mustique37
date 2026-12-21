#!/usr/bin/env bash
# Schrijft de vroom-express-configuratie uit environment variables en start de officiële entrypoint.
set -Eeuo pipefail

: "${OSRM_HOST:?OSRM_HOST ontbreekt: zet die op de private naam van de osrm-dienst}"

mkdir -p /conf
cat >/conf/config.yml <<EOF
cliArgs:
  geometry: false
  planmode: false
  threads: ${VROOM_THREADS}
  explore: ${VROOM_EXPLORE}
  limit: '${VROOM_BODY_LIMIT}'
  logdir: '/conf'
  logsize: '20M'
  maxlocations: ${VROOM_MAX_LOCATIONS}
  maxvehicles: ${VROOM_MAX_VEHICLES}
  override: ['g', 'l', 't', 'x']
  path: ''
  port: ${PORT}
  router: 'osrm'
  timeout: ${VROOM_TIMEOUT_MS}
  baseurl: '/'
routingServers:
  osrm:
    car:
      host: '${OSRM_HOST}'
      port: '${OSRM_PORT}'
EOF

printf '{"ts":"%s","service":"vroom","level":"info","msg":"configuratie geschreven, poort %s, maximaal %s locaties"}\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$PORT" "$VROOM_MAX_LOCATIONS"

exec bash /docker-entrypoint.sh
