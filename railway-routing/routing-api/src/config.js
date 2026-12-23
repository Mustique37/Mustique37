import { availableParallelism } from "node:os";

// Configuratie uit environment variables, met veilige standaardwaarden.
// Geen enkele waarde hier is geheim, behalve ROUTING_API_KEY.

function readInt(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} moet een geheel getal tussen ${min} en ${max} zijn`);
  }
  return value;
}

function readFloat(env, name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseFloat(String(raw));
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} moet een getal tussen ${min} en ${max} zijn`);
  }
  return value;
}

function parseCoord(raw, name) {
  const parts = String(raw).split(",").map((p) => Number.parseFloat(p.trim()));
  if (parts.length !== 2 || parts.some((p) => !Number.isFinite(p))) {
    throw new Error(`${name} moet de vorm "lengtegraad,breedtegraad" hebben`);
  }
  return { lng: parts[0], lat: parts[1] };
}

function parseBounds(raw) {
  const parts = String(raw).split(",").map((p) => Number.parseFloat(p.trim()));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) {
    throw new Error('ALLOWED_BOUNDS moet de vorm "minLng,minLat,maxLng,maxLat" hebben');
  }
  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng >= maxLng || minLat >= maxLat) throw new Error("ALLOWED_BOUNDS is ongeldig");
  return { minLng, minLat, maxLng, maxLat };
}

function trimSlash(url) {
  return String(url).replace(/\/+$/, "");
}

// Volledige URL, of host en poort apart. Railway geeft de private naam van een dienst
// als referentie (bijvoorbeeld ${{vroom.RAILWAY_PRIVATE_DOMAIN}}), zonder schema en poort.
function serviceUrl(env, prefix, fallbackHost, fallbackPort) {
  const url = env[`${prefix}_URL`];
  if (url) return trimSlash(url);
  const host = env[`${prefix}_HOST`] || fallbackHost;
  const port = readInt(env, `${prefix}_PORT`, fallbackPort, { min: 1, max: 65535 });
  const shown = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${shown}:${port}`;
}

export function loadConfig(env = process.env, cores = availableParallelism()) {
  const apiKey = env.ROUTING_API_KEY ?? "";
  if (apiKey.length < 32) {
    throw new Error("ROUTING_API_KEY ontbreekt of is korter dan 32 tekens");
  }
  return {
    port: readInt(env, "PORT", 8080, { min: 1, max: 65535 }),
    host: env.HOST || "::",
    apiKey,
    vroomUrl: serviceUrl(env, "VROOM", "vroom.railway.internal", 3000),
    osrmUrl: serviceUrl(env, "OSRM", "osrm.railway.internal", 5000),
    osrmProfile: env.OSRM_PROFILE || "driving",
    maxConcurrentJobs: readInt(env, "MAX_CONCURRENT_JOBS", 1, { min: 1, max: 8 }),
    jobTtlMs: readInt(env, "JOB_TTL_HOURS", 24, { min: 1, max: 168 }) * 3_600_000,
    dataDir: env.DATA_DIR || "/data",
    clusterMaxStops: readInt(env, "CLUSTER_MAX_STOPS", 800, { min: 50, max: 5000 }),
    maxStops: readInt(env, "MAX_STOPS", 15000, { min: 1, max: 100000 }),
    maxVehicles: readInt(env, "MAX_VEHICLES", 500, { min: 1, max: 5000 }),
    vroomTimeoutMs: readInt(env, "VROOM_TIMEOUT_MS", 900_000, { min: 10_000, max: 3_600_000 }),
    osrmTimeoutMs: readInt(env, "OSRM_TIMEOUT_MS", 120_000, { min: 5_000, max: 900_000 }),
    defaultExploration: readInt(env, "VROOM_EXPLORATION", 3, { min: 0, max: 5 }),
    vroomThreads: readInt(env, "VROOM_THREADS", 4, { min: 1, max: 64 }),
    // Eigen zoekmotor na VROOM. SEARCH_ENABLED=0 zet hem uit: dan geldt de werkwijze met alleen VROOM.
    searchEnabled: readInt(env, "SEARCH_ENABLED", 1, { min: 0, max: 1 }) === 1,
    searchThreads: readInt(env, "SEARCH_THREADS", Math.max(1, Math.min(8, cores)), { min: 1, max: 64 }),
    searchMaxStops: readInt(env, "SEARCH_MAX_STOPS", 3500, { min: 0, max: 10_000 }),
    osrmMaxRoutePoints: readInt(env, "OSRM_MAX_ROUTE_POINTS", 4900, { min: 10, max: 100000 }),
    statusProbe: parseCoord(env.STATUS_PROBE_COORD || "4.3517,50.8466", "STATUS_PROBE_COORD"),
    bounds: parseBounds(env.ALLOWED_BOUNDS || "2.3,49.4,6.5,51.6"),
    maxBodyBytes: readInt(env, "MAX_BODY_MB", 20, { min: 1, max: 200 }) * 1024 * 1024,
    defaultServiceS: readInt(env, "DEFAULT_SERVICE_S", 120, { min: 0, max: 7200 }),
    averageSpeedKmh: readFloat(env, "AVERAGE_SPEED_KMH", 45, { min: 5, max: 130 }),
    logLevel: env.LOG_LEVEL || "info",
  };
}
