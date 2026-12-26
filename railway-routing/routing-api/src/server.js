import http from "node:http";
import { pathToFileURL } from "node:url";
import { makeAuthenticator, makeFailureLimiter } from "./auth.js";
import { loadConfig } from "./config.js";
import { JobManager, publicJob } from "./jobs.js";
import { createLogger } from "./logger.js";
import { runOptimization } from "./optimizer.js";
import { createOsrmClient } from "./osrm.js";
import { normalizeOptimizeRequest, normalizeRouteRequest, ValidationError } from "./validate.js";
import { createVroomClient } from "./vroom.js";

const VERSION = "1.2.0";

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function readJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, "payload_too_large", "De opdracht is te groot"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new HttpError(400, "invalid_json", "Ongeldige JSON"));
      }
    });
    req.on("error", reject);
  });
}

export function createApp(config, { vroom, osrm, log } = {}) {
  log = log ?? createLogger(config.logLevel);
  vroom = vroom ?? createVroomClient(config);
  osrm = osrm ?? createOsrmClient(config);
  const isAuthorized = makeAuthenticator(config.apiKey);
  const limiter = makeFailureLimiter();
  const startedAt = Date.now();

  const jobs = new JobManager({
    maxConcurrent: config.maxConcurrentJobs,
    ttlMs: config.jobTtlMs,
    dataDir: config.dataDir,
    log,
    runner: (request, { signal, onProgress, jobId }) => {
      const tagged = (level) => (m, f) => log[level](m, { ...f, job: jobId });
      return runOptimization(request, {
        vroom,
        osrm,
        config,
        signal,
        onProgress,
        log: { info: tagged("info"), warn: tagged("warn"), error: tagged("error") },
      });
    },
  });

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0].trim();

    // Publieke gezondheidscontrole voor Railway: zonder details en zonder afhankelijkheden.
    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { status: "ok", version: VERSION });
    }

    if (limiter.isBlocked(ip)) throw new HttpError(429, "too_many_attempts", "Te veel foutieve pogingen, probeer later opnieuw");
    if (!isAuthorized(req.headers)) {
      limiter.recordFailure(ip);
      throw new HttpError(401, "unauthorized", "Ongeldige of ontbrekende API-sleutel");
    }

    if (req.method === "GET" && url.pathname === "/v1/status") {
      const [vroomHealth, osrmHealth] = await Promise.all([vroom.health(), osrm.health()]);
      return send(res, 200, {
        api: { ok: true, version: VERSION, uptimeS: Math.round((Date.now() - startedAt) / 1000), jobs: jobs.stats() },
        vroom: vroomHealth,
        osrm: osrmHealth,
        limits: {
          maxStops: config.maxStops,
          maxVehicles: config.maxVehicles,
          clusterMaxStops: config.clusterMaxStops,
          maxConcurrentJobs: config.maxConcurrentJobs,
        },
        search: { enabled: config.searchEnabled, threads: config.searchThreads, maxStops: config.searchMaxStops },
      });
    }

    if (req.method === "POST" && url.pathname === "/v1/optimize") {
      const body = await readJson(req, config.maxBodyBytes);
      const normalized = normalizeOptimizeRequest(body, config);
      const idem = req.headers["idempotency-key"];
      const idempotencyKey = typeof idem === "string" && idem.length > 0 && idem.length <= 200 ? idem : null;
      const { job, deduplicated } = jobs.submit(normalized, { idempotencyKey });
      return send(res, deduplicated ? 200 : 202, { ...publicJob(job, jobs.queuePosition(job.id)), deduplicated });
    }

    const jobMatch = url.pathname.match(/^\/v1\/jobs\/([0-9a-f-]{36})$/);
    if (jobMatch && req.method === "GET") {
      const job = jobs.get(jobMatch[1]);
      if (!job) throw new HttpError(404, "not_found", "Opdracht niet gevonden of verlopen");
      return send(res, 200, publicJob(job, jobs.queuePosition(job.id)));
    }
    if (jobMatch && req.method === "DELETE") {
      const ok = jobs.cancel(jobMatch[1]);
      if (!ok) throw new HttpError(409, "not_cancellable", "Deze opdracht kan niet meer geannuleerd worden");
      return send(res, 202, { jobId: jobMatch[1], status: "cancelling" });
    }

    if (req.method === "POST" && url.pathname === "/v1/route") {
      const body = await readJson(req, config.maxBodyBytes);
      const { points, includeGeometry, fullGeometry } = normalizeRouteRequest(body, config);
      const road = await osrm.route(points, { includeGeometry, fullGeometry });
      return send(res, 200, {
        distanceM: Math.round(road.distanceM),
        durationS: Math.round(road.durationS),
        // Zelfde waarde onder de naam die ook in de routes van /v1/optimize staat.
        drivingS: Math.round(road.durationS),
        legs: road.legs.map((l) => ({ distanceM: Math.round(l.distanceM), durationS: Math.round(l.durationS) })),
        geometry: road.geometry,
      });
    }

    throw new HttpError(404, "not_found", "Onbekend adres");
  }

  const server = http.createServer((req, res) => {
    const t0 = Date.now();
    handle(req, res)
      .catch((err) => {
        if (err instanceof ValidationError) return send(res, 400, { error: { code: err.code, message: err.message } });
        if (err instanceof HttpError) return send(res, err.status, { error: { code: err.code, message: err.message } });
        if (err?.name === "UpstreamError") {
          return send(res, 502, { error: { code: err.code, message: err.message, service: err.service } });
        }
        log.error("onverwachte fout", { code: err?.code ?? "internal_error" });
        return send(res, 500, { error: { code: "internal_error", message: "Interne fout" } });
      })
      .finally(() => {
        // Alleen methode, pad zonder id's, status en duur: geen persoonsgegevens.
        const pathOnly = (req.url || "").split("?")[0].replace(/[0-9a-f-]{36}/g, ":id");
        log.debug("aanvraag", { method: req.method, path: pathOnly, status: res.statusCode, ms: Date.now() - t0 });
      });
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;

  return { server, jobs };
}

export async function start() {
  const config = loadConfig();
  const log = createLogger(config.logLevel);
  const { server, jobs } = createApp(config, { log });
  await jobs.init();
  const cleanup = setInterval(() => jobs.cleanup().catch(() => {}), 10 * 60_000);
  cleanup.unref();
  const onListening = () => log.info("routing-api gestart", { port: config.port, version: VERSION });
  server.once("error", (err) => {
    // Zonder IPv6 in de container: terugvallen op IPv4.
    if (err.code === "EAFNOSUPPORT" && config.host === "::") {
      log.warn("geen IPv6 beschikbaar, luisteren op IPv4");
      server.listen(config.port, "0.0.0.0", onListening);
      return;
    }
    log.error("starten mislukt", { code: err.code ?? "unknown" });
    process.exit(1);
  });
  server.listen(config.port, config.host, onListening);
  const stop = async (signal) => {
    log.info("afsluiten", { signal });
    server.close();
    await jobs.shutdown();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  start().catch((err) => {
    process.stderr.write(`${JSON.stringify({ level: "error", msg: "start mislukt", reason: err.message })}\n`);
    process.exit(1);
  });
}
