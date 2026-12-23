import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { progressNow } from "./progress.js";

// Asynchrone opdrachten met wachtrij, voortgang, annulering, opslag op schijf
// en bescherming tegen dubbele berekeningen.

const ACTIVE = new Set(["queued", "running"]);

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function requestFingerprint(request) {
  return createHash("sha256").update(canonical(request)).digest("hex");
}

export class JobManager {
  constructor({ runner, maxConcurrent = 1, ttlMs = 86_400_000, dataDir = null, log }) {
    this.runner = runner;
    this.maxConcurrent = maxConcurrent;
    this.ttlMs = ttlMs;
    this.dir = dataDir ? path.join(dataDir, "jobs") : null;
    this.log = log;
    this.jobs = new Map();
    this.byKey = new Map();
    this.queue = [];
    this.running = 0;
    this.persistent = false;
    this.writeChains = new Map();
  }

  async init() {
    if (!this.dir) return;
    try {
      await mkdir(this.dir, { recursive: true });
      for (const f of await readdir(this.dir)) {
        if (f.endsWith(".tmp")) await rm(path.join(this.dir, f), { force: true }).catch(() => {});
      }
      const files = (await readdir(this.dir)).filter((f) => f.endsWith(".json"));
      for (const f of files) {
        try {
          const job = JSON.parse(await readFile(path.join(this.dir, f), "utf8"));
          if (ACTIVE.has(job.status)) {
            // Een herstart onderbrak deze opdracht: markeer als mislukt, opnieuw indienen mag.
            job.status = "failed";
            job.error = { code: "interrupted", message: "De dienst werd herstart tijdens de berekening. Dien de opdracht opnieuw in." };
            job.finishedAt = new Date().toISOString();
            job.request = null;
            // De klok van de voortgang hoorde bij de vorige start.
            delete job.progress?.clock;
            this.persistent = true;
            await this.#write(job);
          }
          this.jobs.set(job.id, job);
          if (job.status === "done") this.byKey.set(job.key, job.id);
        } catch {
          // Onleesbaar bestand: overslaan.
        }
      }
      this.persistent = true;
      this.log?.info("opdrachten geladen", { jobs: this.jobs.size });
    } catch (err) {
      this.persistent = false;
      this.log?.warn("geen permanente opslag voor opdrachten", { reason: err.code ?? "unknown" });
    }
  }

  // Schrijfacties per opdracht na elkaar, met een momentopname van de toestand,
  // zodat een tragere schrijfactie nooit een nieuwere toestand overschrijft.
  #write(job) {
    if (!this.persistent || !this.dir) return Promise.resolve();
    const { request, controller, ...stored } = job;
    const snapshot = JSON.stringify(stored);
    const file = path.join(this.dir, `${job.id}.json`);
    const previous = this.writeChains.get(job.id) ?? Promise.resolve();
    const next = previous.then(async () => {
      const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        await writeFile(tmp, snapshot);
        await rename(tmp, file);
      } catch (err) {
        this.log?.warn("opdracht niet opgeslagen", { reason: err.code ?? "unknown" });
        await rm(tmp, { force: true }).catch(() => {});
      }
    });
    this.writeChains.set(job.id, next);
    next.finally(() => {
      if (this.writeChains.get(job.id) === next) this.writeChains.delete(job.id);
    });
    return next;
  }

  /**
   * Dien een opdracht in. Een identieke opdracht die nog loopt of klaar is,
   * geeft dezelfde opdracht terug in plaats van een nieuwe berekening.
   */
  submit(request, { idempotencyKey = null } = {}) {
    const key = idempotencyKey ? `idem:${idempotencyKey}` : `hash:${requestFingerprint(request)}`;
    const existingId = this.byKey.get(key);
    const existing = existingId ? this.jobs.get(existingId) : null;
    if (existing && (ACTIVE.has(existing.status) || existing.status === "done") && !this.#expired(existing)) {
      return { job: existing, deduplicated: true };
    }
    const now = new Date().toISOString();
    const job = {
      id: randomUUID(),
      key,
      status: "queued",
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      progress: { phase: "wachtrij", percent: 0, message: "In de wachtrij" },
      counts: { stops: request.stops.length, vehicles: request.vehicles.length },
      result: null,
      error: null,
      request,
      controller: null,
    };
    this.jobs.set(job.id, job);
    this.byKey.set(key, job.id);
    this.queue.push(job.id);
    this.#write(job);
    this.log?.info("opdracht ontvangen", { job: job.id, stops: job.counts.stops, vehicles: job.counts.vehicles });
    queueMicrotask(() => this.#pump());
    return { job, deduplicated: false };
  }

  get(id) {
    const job = this.jobs.get(id);
    if (!job || this.#expired(job)) return null;
    return job;
  }

  queuePosition(id) {
    const idx = this.queue.indexOf(id);
    return idx === -1 ? null : idx + 1;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || !ACTIVE.has(job.status)) return false;
    if (job.status === "queued") {
      this.queue = this.queue.filter((q) => q !== id);
      this.#finish(job, "cancelled", null, { code: "cancelled", message: "Opdracht geannuleerd" });
    } else {
      job.controller?.abort(new Error("geannuleerd"));
    }
    return true;
  }

  stats() {
    let queued = 0;
    let running = 0;
    for (const j of this.jobs.values()) {
      if (j.status === "queued") queued += 1;
      if (j.status === "running") running += 1;
    }
    return { queued, running, stored: this.jobs.size, persistent: this.persistent };
  }

  async shutdown() {
    for (const job of this.jobs.values()) {
      if (job.status === "running") job.controller?.abort(new Error("afsluiten"));
    }
  }

  #expired(job) {
    const ref = job.finishedAt ?? job.createdAt;
    return Date.now() - Date.parse(ref) > this.ttlMs && !ACTIVE.has(job.status);
  }

  async cleanup() {
    for (const job of [...this.jobs.values()]) {
      if (!this.#expired(job)) continue;
      this.jobs.delete(job.id);
      if (this.byKey.get(job.key) === job.id) this.byKey.delete(job.key);
      if (this.dir) await rm(path.join(this.dir, `${job.id}.json`), { force: true }).catch(() => {});
    }
  }

  #finish(job, status, result, error) {
    job.status = status;
    job.finishedAt = new Date().toISOString();
    // Vanaf nu loopt er niets meer: bewaar de stand van dit moment.
    job.progress = progressNow(job.progress);
    job.result = result;
    job.error = error;
    job.request = null;
    job.controller = null;
    if (status !== "done" && this.byKey.get(job.key) === job.id) this.byKey.delete(job.key);
    this.#write(job);
  }

  #pump() {
    while (this.running < this.maxConcurrent && this.queue.length) {
      const id = this.queue.shift();
      const job = this.jobs.get(id);
      if (!job || job.status !== "queued") continue;
      this.running += 1;
      job.status = "running";
      job.startedAt = new Date().toISOString();
      job.controller = new AbortController();
      let lastWrite = 0;
      const onProgress = (p) => {
        job.progress = { ...p };
        if (Date.now() - lastWrite > 2000) {
          lastWrite = Date.now();
          this.#write(job);
        }
      };
      this.#write(job);
      const t0 = Date.now();
      this.runner(job.request, { signal: job.controller.signal, onProgress, jobId: job.id })
        .then((result) => {
          this.#finish(job, "done", result, null);
          this.log?.info("opdracht klaar", {
            job: job.id,
            ms: Date.now() - t0,
            routes: result.routes.length,
            unassigned: result.unassigned.length,
          });
        })
        .catch((err) => {
          const cancelled = err?.code === "cancelled" || job.controller?.signal.aborted;
          this.#finish(job, cancelled ? "cancelled" : "failed", null, {
            code: cancelled ? "cancelled" : err?.code ?? "internal_error",
            message: cancelled ? "Opdracht geannuleerd" : err?.message ?? "Onbekende fout",
          });
          this.log?.warn("opdracht niet gelukt", { job: job.id, code: err?.code ?? "internal_error", ms: Date.now() - t0 });
        })
        .finally(() => {
          this.running -= 1;
          this.#pump();
        });
    }
  }
}

export function publicJob(job, position = null) {
  return {
    jobId: job.id,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    queuePosition: position,
    counts: job.counts,
    progress: progressNow(job.progress),
    result: job.status === "done" ? job.result : null,
    error: job.error,
  };
}
