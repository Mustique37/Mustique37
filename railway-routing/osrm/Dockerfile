# OSRM: rijtijden en afstanden op het Belgische wegennet van OpenStreetMap.
# Alleen bereikbaar via het private Railway-netwerk.
FROM ghcr.io/project-osrm/osrm-backend:v26.11.0-debian

# curl en certificaten voor het downloaden van de kaart; het basisimage heeft ze niet.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY start-osrm.sh /usr/local/bin/start-osrm.sh
RUN chmod +x /usr/local/bin/start-osrm.sh

ENV OSRM_DATA_DIR=/data \
    OSRM_PBF_URL=https://download.geofabrik.de/europe/belgium-latest.osm.pbf \
    OSRM_PROFILE=/opt/car.lua \
    OSRM_ALGORITHM=mld \
    OSRM_LISTEN_IP=auto \
    OSRM_PORT=5000 \
    OSRM_THREADS=4 \
    OSRM_MAX_TABLE_SIZE=10000 \
    OSRM_MAX_VIAROUTE_SIZE=5000 \
    OSRM_MAX_TRIP_SIZE=100 \
    OSRM_MAP_VERSION=initial \
    OSRM_KEEP_VERSIONS=1

EXPOSE 5000
CMD ["/usr/local/bin/start-osrm.sh"]
