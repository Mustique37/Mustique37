# VROOM: routeoptimalisatie via vroom-express. Alleen bereikbaar via het private Railway-netwerk.
FROM ghcr.io/vroom-project/vroom-docker:v1.15.0

COPY start-vroom.sh /start-vroom.sh
RUN chmod +x /start-vroom.sh

# Standaardwaarden voor minstens 2.500 adressen; aan te passen via Railway-variabelen.
ENV VROOM_ROUTER=osrm \
    VROOM_LOG=/conf \
    PORT=3000 \
    OSRM_HOST=osrm.railway.internal \
    OSRM_PORT=5000 \
    VROOM_THREADS=4 \
    VROOM_EXPLORE=3 \
    VROOM_MAX_LOCATIONS=12000 \
    VROOM_MAX_VEHICLES=500 \
    VROOM_TIMEOUT_MS=900000 \
    VROOM_BODY_LIMIT=300mb

EXPOSE 3000
# Het basisimage gebruikt ENTRYPOINT /bin/bash; dit script schrijft de configuratie en start vroom-express.
CMD ["/start-vroom.sh"]
