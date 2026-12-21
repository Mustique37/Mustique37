# Routing API: de enige publieke dienst. Praat via het private Railway-netwerk met VROOM en OSRM.
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=:: \
    DATA_DIR=/data

WORKDIR /app
COPY package.json ./
COPY src ./src

# Draai niet als root. Wil je opdrachten op het Railway-volume bewaren en geeft dat
# een schrijffout, zet dan RAILWAY_RUN_UID=0 op deze dienst (zie README).
RUN mkdir -p /data && chown -R node:node /app /data
USER node

EXPOSE 8080
CMD ["node", "src/server.js"]
