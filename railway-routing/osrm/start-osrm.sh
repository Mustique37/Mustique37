#!/usr/bin/env bash
# Beheert de OSRM-kaartgegevens op het permanente volume en start de routeserver.
#
# - Eerste start: download België, controleer de controlesom, verwerk met MLD, start.
# - Volgende starts: gebruik de verwerkte gegevens van het volume, geen nieuwe download.
# - Gecontroleerde update: verander OSRM_MAP_VERSION en herstart. De oude kaart blijft
#   antwoorden tot de nieuwe klaar is; daarna wordt er omgeschakeld.
# - Een slot op het volume voorkomt dat twee processen tegelijk een kaart verwerken.
set -Eeuo pipefail

DATA_DIR="${OSRM_DATA_DIR:-/data}"
PBF_URL="${OSRM_PBF_URL:-https://download.geofabrik.de/europe/belgium-latest.osm.pbf}"
PROFILE="${OSRM_PROFILE:-/opt/car.lua}"
ALGORITHM="${OSRM_ALGORITHM:-mld}"
MAP_VERSION="${OSRM_MAP_VERSION:-initial}"
PORT="${OSRM_PORT:-5000}"
LISTEN_IP="${OSRM_LISTEN_IP:-auto}"
THREADS="${OSRM_THREADS:-4}"
MAX_TABLE="${OSRM_MAX_TABLE_SIZE:-10000}"
MAX_VIAROUTE="${OSRM_MAX_VIAROUTE_SIZE:-5000}"
MAX_TRIP="${OSRM_MAX_TRIP_SIZE:-100}"
KEEP_VERSIONS="${OSRM_KEEP_VERSIONS:-1}"
VERIFY_MD5="${OSRM_VERIFY_MD5:-true}"
USE_MMAP="${OSRM_MMAP:-false}"
MIN_FREE_GB="${OSRM_MIN_FREE_GB:-4}"

log() {
  printf '{"ts":"%s","service":"osrm","level":"%s","msg":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2"
}

SAFE_VERSION="$(printf '%s' "$MAP_VERSION" | tr -c 'A-Za-z0-9._-' '_')"
VERSIONS="$DATA_DIR/versions"
TARGET="$VERSIONS/$SAFE_VERSION"
CURRENT="$DATA_DIR/current"
LOCK="$DATA_DIR/.prepare.lock"
mkdir -p "$VERSIONS"

# Railway gebruikt IPv6 op het private netwerk; zonder IPv6 luisteren we op IPv4.
if [ "$LISTEN_IP" = "auto" ]; then
  if [ -s /proc/net/if_inet6 ]; then LISTEN_IP="::"; else LISTEN_IP="0.0.0.0"; fi
fi

is_ready() { [ -n "$1" ] && [ -f "$1/READY" ]; }

point_current_to() {
  ln -sfn "versions/$1" "$DATA_DIR/current.new"
  mv -Tf "$DATA_DIR/current.new" "$CURRENT"
}

check_space() {
  local avail_kb
  avail_kb="$(df -Pk "$DATA_DIR" | awk 'NR==2 {print $4}')"
  if [ -n "$avail_kb" ] && [ "$avail_kb" -lt $((MIN_FREE_GB * 1024 * 1024)) ]; then
    log warn "weinig vrije schijfruimte op het volume: $((avail_kb / 1024)) MB"
  fi
}

cleanup_old() {
  local current_target kept=0 dir
  current_target="$(readlink -f "$CURRENT" 2>/dev/null || true)"
  while read -r dir; do
    [ -z "$dir" ] && continue
    dir="${dir%/}"
    [ "$(readlink -f "$dir")" = "$current_target" ] && continue
    if [[ "$dir" == *.tmp ]]; then rm -rf "$dir"; continue; fi
    if [ "$kept" -lt "$KEEP_VERSIONS" ]; then
      kept=$((kept + 1))
    else
      rm -rf "$dir"
      log info "oude kaartversie verwijderd"
    fi
  done < <(ls -1dt "$VERSIONS"/*/ 2>/dev/null || true)
}

fail() {
  log error "$1"
  rm -rf "$2"
  return 1
}

prepare() {
  local target="$1" tmp="$1.tmp" expected actual
  rm -rf "$tmp"
  mkdir -p "$tmp"
  check_space
  log info "kaart downloaden, versie $SAFE_VERSION"
  curl --fail --location --retry 5 --retry-delay 15 --retry-all-errors --silent --show-error \
    -o "$tmp/map.osm.pbf" "$PBF_URL" || { fail "download van de kaart mislukt" "$tmp"; return 1; }
  if [ "$VERIFY_MD5" = "true" ] && [[ "$PBF_URL" == http* ]]; then
    if curl --fail --location --silent --show-error -o "$tmp/map.osm.pbf.md5" "$PBF_URL.md5"; then
      expected="$(cut -d' ' -f1 "$tmp/map.osm.pbf.md5")"
      actual="$(md5sum "$tmp/map.osm.pbf" | cut -d' ' -f1)"
      [ "$expected" = "$actual" ] || { fail "controlesom van de kaart klopt niet" "$tmp"; return 1; }
      log info "controlesom in orde"
    else
      log warn "geen controlesom beschikbaar, verder zonder controle"
    fi
  fi
  log info "wegennet extraheren"
  osrm-extract -p "$PROFILE" -t "$THREADS" "$tmp/map.osm.pbf" || { fail "osrm-extract mislukt" "$tmp"; return 1; }
  if [ "$ALGORITHM" = "ch" ]; then
    log info "contraheren, CH"
    osrm-contract -t "$THREADS" "$tmp/map.osrm" || { fail "osrm-contract mislukt" "$tmp"; return 1; }
  else
    log info "partitioneren en aanpassen, MLD"
    osrm-partition -t "$THREADS" "$tmp/map.osrm" || { fail "osrm-partition mislukt" "$tmp"; return 1; }
    osrm-customize -t "$THREADS" "$tmp/map.osrm" || { fail "osrm-customize mislukt" "$tmp"; return 1; }
  fi
  rm -f "$tmp/map.osm.pbf" "$tmp/map.osm.pbf.md5"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$tmp/BUILT_AT"
  printf '%s\n' "$MAP_VERSION" >"$tmp/VERSION"
  touch "$tmp/READY"
  rm -rf "$target"
  mv "$tmp" "$target"
  point_current_to "$SAFE_VERSION"
  log info "kaart klaar en actief, versie $SAFE_VERSION"
  cleanup_old
}

routed_cmd() {
  local dir="$1"
  ROUTED=(osrm-routed --algorithm "$ALGORITHM" --ip "$LISTEN_IP" --port "$PORT" --threads "$THREADS"
    --max-table-size "$MAX_TABLE" --max-viaroute-size "$MAX_VIAROUTE" --max-trip-size "$MAX_TRIP")
  if [ "$USE_MMAP" = "true" ]; then ROUTED+=(--mmap); fi
  ROUTED+=("$dir/map.osrm")
}

serve_forever() {
  local dir="$1"
  log info "routeserver start op poort $PORT, versie $(cat "$dir/VERSION" 2>/dev/null || echo onbekend)"
  routed_cmd "$dir"
  exec "${ROUTED[@]}"
}

exec 9>"$LOCK"

# 1. De gevraagde versie staat al klaar: meteen starten.
if is_ready "$TARGET"; then
  point_current_to "$SAFE_VERSION"
  serve_forever "$TARGET"
fi

# 2. Er is een oudere kaart: blijf die serveren tot de nieuwe klaar is.
OLD="$(readlink -f "$CURRENT" 2>/dev/null || true)"
if is_ready "$OLD"; then
  routed_cmd "$OLD"
  log info "oude kaart blijft actief tijdens de update"
  "${ROUTED[@]}" &
  OLD_PID=$!
  if flock -n 9; then
    if prepare "$TARGET"; then
      log info "omschakelen naar de nieuwe kaart"
      kill "$OLD_PID" 2>/dev/null || true
      wait "$OLD_PID" 2>/dev/null || true
      serve_forever "$TARGET"
    fi
    log error "update mislukt, de oude kaart blijft actief"
  else
    log warn "een andere verwerking loopt al, de oude kaart blijft actief"
  fi
  wait "$OLD_PID"
  exit $?
fi

# 3. Nog geen kaart: wacht op het slot, verwerk en start.
log info "nog geen kaart op het volume, eerste verwerking start"
flock 9
if ! is_ready "$TARGET"; then
  prepare "$TARGET"
fi
serve_forever "$TARGET"
