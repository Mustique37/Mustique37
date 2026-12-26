import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { makeAuthenticator } from "../src/auth.js";
import { apportionVehicles, balancedKMeans, haversineKm, planClusters } from "../src/cluster.js";
import { loadConfig } from "../src/config.js";
import { thinLine } from "../src/geometry.js";
import { JobManager, requestFingerprint } from "../src/jobs.js";
import { createLogger, sanitize } from "../src/logger.js";
import { createApp } from "../src/server.js";
import { normalizeOptimizeRequest, normalizeRouteRequest, ValidationError } from "../src/validate.js";
import { createVroomClient } from "../src/vroom.js";
import { applyStartRules, earliestServiceS, firstToLastMatrix, runOptimization, startClasses } from "../src/optimizer.js";
import { until } from "./helpers.js";

const KEY = "test-sleutel-0123456789-abcdefghijklmnop";
const baseConfig = (extra = {}) => loadConfig({ ROUTING_API_KEY: KEY, DATA_DIR: "", ...extra });
// De werkwijze met alleen VROOM: terugval wanneer de zoekmotor een zone niet aankan.
const vroomOnly = (extra = {}) => baseConfig({ SEARCH_ENABLED: "0", ...extra });

// Synthetische punten in Noord-België, deterministisch.
function syntheticStops(n, seed = 7) {
  let a = seed;
  const rand = () => {
    a = (a * 1664525 + 1013904223) % 4294967296;
    return a / 4294967296;
  };
  return Array.from({ length: n }, (_, i) => ({
    id: `stop-${i + 1}`,
    lat: 50.75 + rand() * 0.6,
    lng: 3.3 + rand() * 1.2,
    parcels: 1 + Math.floor(rand() * 2),
  }));
}

const DEPOT = { lat: 50.8466, lng: 4.3517 };

test("config weigert een korte sleutel", () => {
  assert.throws(() => loadConfig({ ROUTING_API_KEY: "kort" }), /ROUTING_API_KEY/);
});

test("config bouwt de private adressen van VROOM en OSRM", () => {
  const std = baseConfig();
  assert.equal(std.vroomUrl, "http://vroom.railway.internal:3000");
  assert.equal(std.osrmUrl, "http://osrm.railway.internal:5000");
  const ref = baseConfig({ VROOM_HOST: "vroom-x.railway.internal", VROOM_PORT: "3100", OSRM_HOST: "fd12::5", OSRM_PORT: "5001" });
  assert.equal(ref.vroomUrl, "http://vroom-x.railway.internal:3100");
  assert.equal(ref.osrmUrl, "http://[fd12::5]:5001");
  const url = baseConfig({ VROOM_URL: "http://elders:9000/", VROOM_HOST: "genegeerd" });
  assert.equal(url.vroomUrl, "http://elders:9000");
  assert.throws(() => baseConfig({ OSRM_PORT: "99999" }), /OSRM_PORT/);
});

test("config: hoogstens 8 rekendraden, ook op een machine met veel kernen", () => {
  const env = { ROUTING_API_KEY: KEY };
  assert.deepEqual([1, 4, 48].map((cores) => loadConfig(env, cores).searchThreads), [1, 4, 8]);
  assert.equal(loadConfig({ ...env, SEARCH_THREADS: "12" }, 48).searchThreads, 12);
});

test("authenticatie met Bearer en X-API-Key", () => {
  const ok = makeAuthenticator(KEY);
  assert.equal(ok({ authorization: `Bearer ${KEY}` }), true);
  assert.equal(ok({ "x-api-key": KEY }), true);
  assert.equal(ok({ authorization: "Bearer fout" }), false);
  assert.equal(ok({}), false);
});

test("logs bevatten geen coördinaten of id's", () => {
  const out = sanitize({ lat: 51, lng: 3, stopId: "x", stops: 5, msg: "ok", list: [1, 2], name: "Jan" });
  assert.deepEqual(out, { stops: 5, msg: "ok" });
});

test("validatie normaliseert een geldige opdracht", () => {
  const cfg = baseConfig();
  const req = normalizeOptimizeRequest(
    { depot: DEPOT, vehicles: { count: 3 }, stops: syntheticStops(10), options: { shiftStart: "07:30" } },
    cfg,
  );
  assert.equal(req.vehicles.length, 3);
  assert.equal(req.vehicles[0].id, "route-01");
  assert.equal(req.options.shiftStart, 7.5 * 3600);
  assert.equal(req.stops.length, 10);
  assert.ok(req.stops.every((s) => s.serviceS >= cfg.defaultServiceS));
});

test("validatie: een vroege start kan alleen als alle wagens samen vertrekken", () => {
  const job = (vehicles) => ({ depot: DEPOT, vehicles, stops: [{ id: "a", ...DEPOT }], options: { earlyStart: [{ start: "05:00", minDriveMinutes: 60 }] } });
  const config = baseConfig();
  assert.equal(normalizeOptimizeRequest(job([{ id: "1" }, { id: "2", shiftStart: "08:00" }]), config).vehicles.length, 2);
  for (const other of [{ shiftStart: "09:00" }, { start: { lat: DEPOT.lat + 0.1, lng: DEPOT.lng } }]) {
    assert.throws(() => normalizeOptimizeRequest(job([{ id: "1" }, { id: "2", ...other }]), config), ValidationError);
  }
});

test("validatie weigert dubbele id's en punten buiten België", () => {
  const cfg = baseConfig();
  const stops = syntheticStops(2);
  stops[1].id = stops[0].id;
  assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops }, cfg), ValidationError);
  assert.throws(
    () =>
      normalizeOptimizeRequest(
        { depot: DEPOT, vehicles: { count: 1 }, stops: [{ id: "a", lat: 48.85, lng: 2.35 }] },
        cfg,
      ),
    /buiten het toegelaten gebied/,
  );
});

test("route: de weglijn is standaard vereenvoudigd, en een onbekende keuze geeft uitleg", () => {
  const ask = (extra) => normalizeRouteRequest({ points: [DEPOT, { lat: 50.9, lng: 4.1 }], ...extra }, baseConfig());
  assert.deepEqual([ask({}).includeGeometry, ask({}).fullGeometry], [false, false]);
  assert.equal(ask({ includeGeometry: true, geometryDetail: "simplified" }).fullGeometry, false);
  assert.equal(ask({ includeGeometry: true, geometryDetail: "full" }).fullGeometry, true);
  assert.throws(() => ask({ geometryDetail: "alles" }), /geometryDetail/);
  const many = Array.from({ length: 501 }, () => DEPOT);
  assert.equal(ask({ points: many }).points.length, 501);
  assert.throws(() => ask({ points: many, geometryDetail: "full" }), /hoogstens 500 punten/);
});

test("weglijn uitdunnen: nergens verder dan de grens van de echte weg, begin, einde en een doodlopende straat blijven", () => {
  // Een bochtige weg van 4.000 punten, met halfweg een straat in en langs dezelfde weg terug.
  const road = Array.from({ length: 4000 }, (_, i) => [4 + i * 0.0001, 50.8 + Math.sin(i / 60) * 0.004]);
  road.splice(2000, 0, [road[2000][0], 50.9], [road[2000][0], road[2000][1]]);
  const thin = thinLine(road, 5);
  assert.deepEqual([thin[0], thin.at(-1)], [road[0], road.at(-1)]);
  assert.ok(thin.length < 500, `${thin.length} punten`);
  assert.ok(thin.some((p) => p[1] === 50.9), "het einde van de doodlopende straat");
  const scale = Math.cos((50.8 * Math.PI) / 180);
  const xy = (p) => [p[0] * 111_195 * scale, p[1] * 111_195];
  const off = (p, a, b) => {
    const [x, y, ax, ay, bx, by] = [...xy(p), ...xy(a), ...xy(b)];
    const l = (bx - ax) ** 2 + (by - ay) ** 2;
    const s = l ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
    return Math.hypot(x - ax - s * (bx - ax), y - ay - s * (by - ay));
  };
  for (const p of road) assert.ok(thin.slice(1).some((q, i) => off(p, thin[i], q) <= 5.1), `${p} ligt te ver van de lijn`);
  assert.deepEqual(thinLine([], 5), []);
  assert.deepEqual(thinLine([[4, 50], [4, 50]], 5), [[4, 50], [4, 50]]);
  // Rondrit: begin en einde vallen samen, de lijn ertussen mag niet verdwijnen.
  assert.equal(thinLine([[4, 50], [4.1, 50], [4.1, 50.1], [4, 50]], 5).length, 4);
});

test("clustering: 2.500 stops, compacte en gebalanceerde zones", () => {
  const stops = syntheticStops(2500);
  const assignment = balancedKMeans(stops, 4, { maxSize: 800 });
  const sizes = [0, 0, 0, 0];
  assignment.forEach((c) => (sizes[c] += 1));
  assert.equal(sizes.reduce((s, v) => s + v, 0), 2500);
  assert.ok(Math.max(...sizes) <= 800, `te grote zone: ${sizes}`);
});

test("voertuigen worden volledig en minstens één per zone verdeeld", () => {
  const counts = apportionVehicles([10, 30, 60], 20);
  assert.equal(counts.reduce((s, v) => s + v, 0), 20);
  assert.ok(counts.every((c) => c >= 1));
  assert.ok(counts[2] > counts[0]);
});

test("planClusters: elke stop en elk voertuig precies één keer", () => {
  const cfg = baseConfig({ CLUSTER_MAX_STOPS: "700" });
  const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 20 }, stops: syntheticStops(2500) }, cfg);
  const clusters = planClusters(req);
  const stopSeen = new Set();
  const vehSeen = new Set();
  for (const c of clusters) {
    for (const i of c.stopIdx) {
      assert.ok(!stopSeen.has(i));
      stopSeen.add(i);
    }
    for (const v of c.vehicleIdx) {
      assert.ok(!vehSeen.has(v));
      vehSeen.add(v);
    }
    assert.ok(c.vehicleIdx.length >= 1);
  }
  assert.equal(stopSeen.size, 2500);
  assert.equal(vehSeen.size, 20);
  assert.ok(clusters.length >= 4);
});

test("vingerafdruk is gelijk voor identieke opdrachten", () => {
  assert.equal(requestFingerprint({ a: 1, b: [1, 2] }), requestFingerprint({ b: [1, 2], a: 1 }));
  assert.notEqual(requestFingerprint({ a: 1 }), requestFingerprint({ a: 2 }));
});

test("VROOM: een onbereikbaar adres laat de kost niet overlopen", async () => {
  let sent = null;
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      sent = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ code: 0, routes: [], unassigned: [] }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const vroom = createVroomClient(baseConfig({ VROOM_URL: `http://127.0.0.1:${srv.address().port}` }));
    const n = 1200;
    // Stop 5 is onbereikbaar: 10 dagen rijden en 10.000 km, zoals de OSRM-client het invult.
    const table = (near, far) => Array.from({ length: n + 1 }, (_, a) => Array.from({ length: n + 1 }, (_, b) => (a === b ? 0 : a === 5 || b === 5 ? far : near)));
    const matrix = { durations: table(600, 864_000), distances: table(9000, 10_000_000), costs: table(9000, 10_000_000), startIndex: [0, 0], stopOffset: 1 };
    const stops = Array.from({ length: n }, () => ({ serviceS: 60, parcels: 1 }));
    const vehicles = [1, 2].map(() => ({ shiftStart: 0, shiftEnd: 86_340, capacity: null }));
    await vroom.solve({ stops, vehicles, depot: DEPOT, end: "last_stop", options: { mode: "all_vehicles", costMode: "distance" }, matrix, explorationLevel: 1 });
    const { costs, durations } = sent.matrices.car;
    for (const m of [costs, durations]) assert.ok(m.reduce((s, row) => s + Math.max(...row), 0) < 2 ** 32);
    assert.equal(costs[1][2], 9000, "gewone trajecten blijven gelijk");
    assert.ok(durations[1][5] > 86_400, "past nog altijd in geen enkel werkvenster");
    assert.equal(matrix.costs[1][5], 10_000_000, "de eigen tabel blijft ongewijzigd");
  } finally {
    srv.close();
  }
});

test("wachtrij: dubbele opdracht wordt niet opnieuw berekend", async () => {
  let runs = 0;
  const jm = new JobManager({
    runner: async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { summary: {}, routes: [], unassigned: [] };
    },
  });
  const request = { stops: [{ id: "a" }], vehicles: [{ id: "v" }] };
  const a = jm.submit(request);
  const b = jm.submit(request);
  assert.equal(a.job.id, b.job.id);
  assert.equal(b.deduplicated, true);
  await until(() => jm.get(a.job.id).status === "done");
  assert.equal(runs, 1);
  const c = jm.submit(request);
  assert.equal(c.deduplicated, true, "een klare opdracht wordt hergebruikt");
});

test("wachtrij: mislukte opdracht mag opnieuw, annuleren werkt", async () => {
  const jm = new JobManager({
    maxConcurrent: 1,
    runner: async (_r, { signal }) =>
      new Promise((_resolve, reject) => {
        const t = setTimeout(() => reject(Object.assign(new Error("stuk"), { code: "optimization_failed" })), 30);
        signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(Object.assign(new Error("geannuleerd"), { code: "cancelled" }));
        });
      }),
  });
  const first = jm.submit({ stops: [{ id: "x" }], vehicles: [{ id: "v" }] });
  const queued = jm.submit({ stops: [{ id: "y" }], vehicles: [{ id: "v" }] });
  assert.equal(jm.cancel(queued.job.id), true);
  assert.equal(jm.get(queued.job.id).status, "cancelled");
  await until(() => jm.get(first.job.id).status === "failed");
  const again = jm.submit({ stops: [{ id: "x" }], vehicles: [{ id: "v" }] });
  assert.equal(again.deduplicated, false);
});

test("opdrachten blijven bewaard na een herstart", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "routing-"));
  try {
    const jm = new JobManager({ dataDir: dir, runner: async () => ({ summary: { ok: 1 }, routes: [], unassigned: [] }) });
    await jm.init();
    const { job } = jm.submit({ stops: [{ id: "a" }], vehicles: [{ id: "v" }] });
    // Klaar in het geheugen is nog niet klaar op schijf.
    const file = path.join(dir, "jobs", `${job.id}.json`);
    await until(async () => JSON.parse(await readFile(file, "utf8").catch(() => "{}")).status === "done");
    const jm2 = new JobManager({ dataDir: dir, runner: async () => ({}) });
    await jm2.init();
    assert.equal(jm2.get(job.id).status, "done");
    assert.deepEqual(jm2.get(job.id).result.summary, { ok: 1 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Nep-VROOM en nep-OSRM voor een volledige API-test zonder netwerk.
function fakeClients() {
  const vroom = {
    health: async () => ({ ok: true, latencyMs: 1, error: null }),
    solve: async ({ stops, vehicles, options }) => {
      const routes = vehicles.map((_, v) => ({ vehicleIdx: v, stopIdx: [], arrivals: [], startS: options.shiftStart, endS: null }));
      stops.forEach((_, i) => {
        const r = routes[i % vehicles.length];
        r.stopIdx.push(i);
        r.arrivals.push(options.shiftStart + 600 * r.stopIdx.length);
      });
      routes.forEach((r) => (r.endS = r.arrivals.at(-1) ?? options.shiftStart));
      return { routes: routes.filter((r) => r.stopIdx.length), unassignedIdx: [] };
    },
  };
  const osrm = {
    health: async () => ({ ok: true, latencyMs: 1, dataVersion: null, error: null }),
    route: async (points) => {
      const legs = [];
      for (let i = 1; i < points.length; i++) {
        const km = haversineKm(points[i - 1], points[i]) * 1.3;
        legs.push({ distanceM: km * 1000, durationS: (km / 50) * 3600 });
      }
      return {
        distanceM: legs.reduce((s, l) => s + l.distanceM, 0),
        durationS: legs.reduce((s, l) => s + l.durationS, 0),
        legs,
        geometry: null,
      };
    },
  };
  return { vroom, osrm };
}

async function withServer(fn, extraConfig = {}, extraClients = {}) {
  const config = baseConfig(extraConfig);
  const { server } = createApp(config, { ...fakeClients(), log: { info() {}, warn() {}, error() {}, debug() {} }, ...extraClients });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}

const auth = { authorization: `Bearer ${KEY}`, "content-type": "application/json" };

test("API: health is publiek, de rest vraagt een sleutel", async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/v1/status`)).status, 401);
    const status = await (await fetch(`${base}/v1/status`, { headers: auth })).json();
    assert.equal(status.vroom.ok, true);
    assert.equal(status.osrm.ok, true);
  });
});

test("API: optimalisatie van 2.500 stops met 20 wagens, niets kwijt of dubbel", async () => {
  await withServer(
    async (base) => {
      const stops = syntheticStops(2500);
      const res = await fetch(`${base}/v1/optimize`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ depot: DEPOT, end: "depot", vehicles: { count: 20 }, stops }),
      });
      assert.equal(res.status, 202);
      const { jobId } = await res.json();
      let job;
      for (let i = 0; i < 100; i++) {
        job = await (await fetch(`${base}/v1/jobs/${jobId}`, { headers: auth })).json();
        if (job.status === "done" || job.status === "failed") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(job.status, "done", JSON.stringify(job.error));
      const ids = job.result.routes.flatMap((r) => r.stops.map((s) => s.id));
      assert.equal(ids.length, 2500);
      assert.equal(new Set(ids).size, 2500);
      for (const r of job.result.routes) {
        assert.ok(r.distanceM >= r.firstToLastM, "totaal moet minstens de afstand tussen eerste en laatste stop zijn");
        assert.ok(r.depotToFirstM > 0);
      }
      assert.equal(job.result.summary.vehiclesAvailable, 20);
      assert.ok(job.result.summary.clusters >= 4);

      // Dezelfde opdracht opnieuw: geen nieuwe berekening.
      const again = await fetch(`${base}/v1/optimize`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ depot: DEPOT, end: "depot", vehicles: { count: 20 }, stops }),
      });
      assert.equal(again.status, 200);
      assert.equal((await again.json()).jobId, jobId);
    },
    { CLUSTER_MAX_STOPS: "700", SEARCH_ENABLED: "0" },
  );
});

test("API: de route langs een vaste volgorde, met de weglijn in de gevraagde nauwkeurigheid", async () => {
  const asked = [];
  const route = async (points, { includeGeometry, fullGeometry }) => {
    asked.push([includeGeometry, fullGeometry]);
    return { distanceM: 1000.4, durationS: 60.6, legs: [{ distanceM: 1000.4, durationS: 60.6 }], geometry: includeGeometry ? points.map((p) => [p.lng, p.lat]) : null };
  };
  await withServer(
    async (base) => {
      const post = (body) => fetch(`${base}/v1/route`, { method: "POST", headers: auth, body: JSON.stringify({ points: [DEPOT, { lat: 50.9, lng: 4.1 }], ...body }) });
      assert.deepEqual(await (await post({})).json(), { distanceM: 1000, durationS: 61, drivingS: 61, legs: [{ distanceM: 1000, durationS: 61 }], geometry: null });
      assert.equal((await (await post({ includeGeometry: true })).json()).geometry.length, 2);
      assert.equal((await post({ includeGeometry: true, geometryDetail: "full" })).status, 200);
      assert.equal((await post({ includeGeometry: true, geometryDetail: 5 })).status, 400);
      assert.deepEqual(asked, [[false, false], [true, false], [true, true]]);
    },
    {},
    { osrm: { ...fakeClients().osrm, route } },
  );
});

test("API: een fout in de zoekmotor kost geen planning en staat met de opdracht in de log", async () => {
  const lines = [];
  // Een tabel waar de zoekmotor niets mee kan.
  const osrm = { ...fakeClients().osrm, table: async (points) => ({ durations: [], distances: points.map(() => points.map(() => 1000)) }) };
  await withServer(
    async (base) => {
      const stops = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, lat: 51 + i / 100, lng: 3.7 }));
      const body = JSON.stringify({ depot: { lat: 51.05, lng: 3.72 }, vehicles: { count: 2 }, stops });
      const { jobId } = await (await fetch(`${base}/v1/optimize`, { method: "POST", headers: auth, body })).json();
      let job;
      await until(async () => ["done", "failed"].includes((job = await (await fetch(`${base}/v1/jobs/${jobId}`, { headers: auth })).json()).status));
      assert.equal(job.status, "done", JSON.stringify(job.error));
      assert.equal(job.result.summary.engine, "vroom");
      assert.equal(job.result.summary.assigned, 12);
      const line = lines.map((l) => JSON.parse(l)).find((l) => l.msg === "zoekmotor mislukt");
      assert.ok(line?.level === "error" && line.job === jobId && line.reason, JSON.stringify(line));
    },
    {},
    { osrm, log: createLogger("info", (line) => lines.push(line)) },
  );
});

test("API: ongeldige invoer geeft 400 met uitleg", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/v1/optimize`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ depot: DEPOT, vehicles: { count: 0 }, stops: [] }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, "invalid_request");
  });
});

test("VROOM krijgt maximale afstand, rijtijd en balans per wagen mee, zonder stop-id's", async () => {
  let captured;
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      captured = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ code: 0, routes: [], unassigned: [], summary: {} }));
    });
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  try {
    const config = baseConfig({ VROOM_URL: `http://127.0.0.1:${srv.address().port}` });
    const req = normalizeOptimizeRequest(
      {
        depot: DEPOT,
        vehicles: { count: 2 },
        stops: syntheticStops(10),
        options: { maxDistanceKm: 500, maxDrivingTimeS: 36_000, balanceTolerance: 0.1 },
      },
      config,
    );
    await createVroomClient(config).solve({ stops: req.stops, vehicles: req.vehicles, depot: req.depot, end: req.end, options: req.options });
    assert.equal(captured.jobs.length, 10);
    // Net onder de grens: de echte weg wijkt door afronding een fractie af van de tabel.
    assert.equal(captured.vehicles[0].max_distance, 499_900);
    assert.equal(captured.vehicles[0].max_travel_time, 35_940);
    assert.equal(captured.vehicles[0].max_tasks, Math.ceil(5 * 1.1));
    assert.equal(JSON.stringify(captured).includes("stop-"), false);

    const capped = normalizeOptimizeRequest(
      { depot: DEPOT, vehicles: { count: 2 }, stops: syntheticStops(10), options: { maxStopsPerRoute: 4, mode: "max_vehicles" } },
      config,
    );
    await createVroomClient(config).solve({ stops: capped.stops, vehicles: capped.vehicles, depot: capped.depot, end: capped.end, options: capped.options });
    assert.equal(captured.vehicles[0].max_tasks, 4);
    assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(2), options: { maxStopsPerRoute: 0 } }, config), /maxStopsPerRoute/);
  } finally {
    srv.close();
  }
});

test("strategie regio's: één regio per wagen, elke stop precies één keer", () => {
  const config = baseConfig();
  const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 6 }, stops: syntheticStops(300), options: { strategy: "regions" } }, config);
  const clusters = planClusters(req);
  assert.equal(clusters.length, 6);
  assert.deepEqual(clusters.map((c) => c.vehicleIdx.length), [1, 1, 1, 1, 1, 1]);
  const all = clusters.flatMap((c) => c.stopIdx).sort((a, b) => a - b);
  assert.deepEqual(all, Array.from({ length: 300 }, (_, i) => i));
  assert.ok(Math.max(...clusters.map((c) => c.stopIdx.length)) <= Math.ceil((300 / 6) * 1.05));
});

test("strategie groepen: routes blijven binnen de groep, wagens naar werklast", () => {
  const config = baseConfig();
  const stops = syntheticStops(120).map((s, i) => ({ ...s, group: i < 90 ? "Oost-Vlaanderen" : "Antwerpen" }));
  const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 4 }, stops, options: { strategy: "groups" } }, config);
  const clusters = planClusters(req);
  assert.equal(clusters.length, 2);
  for (const c of clusters) assert.equal(new Set(c.stopIdx.map((i) => req.stops[i].group)).size, 1);
  assert.equal(clusters.reduce((s, c) => s + c.vehicleIdx.length, 0), 4);
  const few = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops, options: { strategy: "groups" } }, config);
  assert.throws(() => planClusters(few), (e) => e.code === "too_few_vehicles");
  assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(2), options: { strategy: "x" } }, config), /strategy/);
  assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: [{ ...syntheticStops(1)[0], group: "x".repeat(61) }] }, config), /group/);
});

test("eerste-tot-laatste-km: vertrekpunt op 0 km, echte rijtijden, VROOM krijgt de tabel", async () => {
  const fakeOsrm = { table: async (pts) => ({
    durations: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 600 + i + j))),
    distances: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 10_000 + i + j))),
  }) };
  const vehicles = [{ start: DEPOT }, { start: DEPOT }, { start: { lat: 50.5, lng: 4.9 } }];
  const stops = syntheticStops(3);
  const m = await firstToLastMatrix(fakeOsrm, vehicles, stops);
  assert.deepEqual(m.startIndex, [0, 0, 1]);
  assert.equal(m.stopOffset, 2);
  for (const i of [0, 1]) for (let j = 0; j < 5; j++) assert.equal(m.distances[i][j], 0), assert.equal(m.distances[j][i], 0);
  assert.equal(m.distances[2][3], 10_005);
  assert.equal(m.durations[0][2], 602);

  let captured;
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      captured = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ code: 0, routes: [], unassigned: [], summary: {} }));
    });
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  try {
    const config = baseConfig({ VROOM_URL: `http://127.0.0.1:${srv.address().port}` });
    const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 3 }, stops, options: { maxFirstToLastKm: 193, maxDistanceKm: 500 } }, config);
    await createVroomClient(config).solve({ stops: req.stops, vehicles: req.vehicles, depot: req.depot, end: req.end, options: req.options, matrix: m });
    assert.equal(captured.jobs[0].location_index, 2);
    assert.equal(captured.jobs[0].location, undefined);
    assert.deepEqual(captured.vehicles.map((v) => [v.start_index, v.end_index]), [[0, 0], [0, 0], [1, 1]]);
    assert.equal(captured.vehicles[0].max_distance, 192_900);
    assert.ok(captured.matrices.car.durations && captured.matrices.car.distances);
  } finally {
    srv.close();
  }
});

test("kost op km, depot-km tellen niet, vroege start voor verre ritten, vertrek zo laat als mogelijk", async () => {
  const config = baseConfig();
  const at = (h, m) => h * 3600 + m * 60;
  const options = {
    costMode: "distance",
    countDepotKm: false,
    shiftStart: "07:00",
    shiftEnd: "21:00",
    mode: "max_vehicles",
    earlyStart: [{ start: "06:00", minDriveMinutes: 60 }, { start: "05:00", minDriveMinutes: 120 }],
  };
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: syntheticStops(4), options }, config);
  assert.equal(req.options.costMode, "distance");
  assert.equal(req.options.countDepotKm, false);
  assert.deepEqual(req.options.earlyStart, [{ startS: at(5, 0), minDriveS: 7200 }, { startS: at(6, 0), minDriveS: 3600 }]);
  assert.equal(req.options.firstDeliveryS, at(7, 0));
  assert.equal(earliestServiceS(20 * 60, req.options), at(7, 20), "dichtbij: vertrek om 07:00");
  assert.equal(earliestServiceS(61 * 60, req.options), at(7, 1), "vanaf 1 uur: vertrek vanaf 06:00, nooit levering voor 07:00");
  assert.equal(earliestServiceS(100 * 60, req.options), at(7, 40));
  assert.equal(earliestServiceS(200 * 60, req.options), at(8, 20), "vanaf 2 uur: vertrek vanaf 05:00");

  const bad = (o) => () => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(1), options: o }, config);
  assert.throws(bad({ costMode: "geld" }), /costMode/);
  assert.throws(bad({ countDepotKm: "nee" }), /countDepotKm/);
  assert.throws(bad({ shiftStart: "07:00", earlyStart: [{ start: "07:30", minDriveMinutes: 60 }] }), /earlyStart/);
  assert.throws(bad({ earlyStart: [{ start: "05:00" }] }), /minDriveMinutes/);
  assert.equal(normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(1) }, config).options.firstDeliveryS, null);

  const fakeOsrm = { fromOne: async (_o, pts) => ({ durations: pts.map((_, i) => [20, 100, 200, 0][i] * 60), distances: pts.map(() => 0) }) };
  const solveStops = await applyStartRules(req, fakeOsrm);
  assert.deepEqual(solveStops.map((s) => s.timeWindow), [
    [at(7, 20), at(21, 0)], [at(7, 40), at(21, 0)], [at(8, 20), at(21, 0)], [at(7, 0), at(21, 0)],
  ]);
  assert.equal(req.stops[0].timeWindow, null, "de oorspronkelijke stops blijven ongewijzigd");
  const late = await applyStartRules({ ...req, options: { ...req.options, firstDeliveryS: at(22, 0) } }, fakeOsrm);
  assert.ok(late.every((s) => s.timeWindow[0] > at(21, 0)), "te laat voor elke wagen: nooit vroeger leveren dan het mag");

  let captured;
  const srv = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      captured = JSON.parse(body);
      rs.writeHead(200, { "content-type": "application/json" });
      rs.end(JSON.stringify({ code: 0, unassigned: [], summary: {}, routes: [{ vehicle: 1, steps: [
        { type: "start", arrival: at(5, 0), duration: 0 },
        { type: "job", id: 2, arrival: at(6, 40), duration: 6000, waiting_time: 3600, service: 240 },
        { type: "job", id: 3, arrival: 30_840, duration: 9000, waiting_time: 0, service: 240 },
      ] }] }));
    });
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  try {
    const vconfig = baseConfig({ VROOM_URL: `http://127.0.0.1:${srv.address().port}` });
    const solved = await createVroomClient(vconfig).solve({ stops: solveStops, vehicles: req.vehicles, depot: req.depot, end: req.end, options: req.options });
    assert.deepEqual(captured.vehicles[0].costs, { per_hour: 0, per_km: 1000, fixed: 10_000_000 });
    assert.deepEqual(captured.vehicles[0].time_window, [at(5, 0), at(21, 0)]);
    assert.equal(captured.vehicles[0].end, undefined, "geen terugrit");
    assert.deepEqual(captured.jobs[1].time_windows, [[at(7, 40), at(21, 0)]]);
    const r = solved.routes[0];
    assert.deepEqual(r.stopIdx, [1, 2]);
    assert.equal(r.startS, at(6, 0), "vertrek om 06:00 in plaats van om 05:00 te wachten bij de klant");
    assert.deepEqual(r.arrivals, [at(7, 40), 30_840]);
    assert.equal(r.endS, 30_840 + 240, "klaar na de laatste levering");

    const timeReq = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(2), options: { mode: "max_vehicles" } }, config);
    await createVroomClient(vconfig).solve({ stops: timeReq.stops, vehicles: timeReq.vehicles, depot: timeReq.depot, end: timeReq.end, options: timeReq.options });
    assert.deepEqual(captured.vehicles[0].costs, { fixed: 36_000 });
    assert.deepEqual(captured.vehicles[0].time_window, [at(8, 0), at(21, 0)]);
    assert.ok(captured.vehicles[0].end, "terug naar het depot is nog altijd de standaard");
  } finally {
    srv.close();
  }
});

test("hoogstens 12 uur per rit: tweede stap met een vast venster per vertrekuur", async () => {
  const config = vroomOnly();
  const at = (h, m) => h * 3600 + m * 60;
  const req = normalizeOptimizeRequest(
    {
      depot: DEPOT, end: "last_stop", vehicles: { count: 3 }, stops: syntheticStops(6),
      options: {
        shiftStart: "07:00", shiftEnd: "21:00", maxRouteDurationS: 12 * 3600,
        earlyStart: [{ start: "05:00", minDriveMinutes: 120 }, { start: "06:00", minDriveMinutes: 60 }],
      },
    },
    config,
  );
  assert.equal(req.options.maxRouteDurationS, 43_200);
  const classes = startClasses(req.vehicles, [{ vehicleIdx: 0, startS: at(5, 0) }, { vehicleIdx: 1, startS: at(6, 40) }], req.options);
  assert.deepEqual(classes.map((v) => [v.shiftStart, v.shiftEnd, v.exactWindow]), [
    [at(5, 0), at(17, 0), true], [at(6, 0), at(18, 0), true], [at(7, 0), at(19, 0), true],
  ]);
  assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(1), options: { maxRouteDurationS: 60 } }, config), /maxRouteDurationS/);

  const calls = [];
  const vroom = {
    solve: async ({ vehicles, explorationLevel, options }) => {
      calls.push({ windows: vehicles.map((v) => [v.shiftStart, v.shiftEnd, Boolean(v.exactWindow)]), explorationLevel, timeLimitS: options.timeLimitS });
      const routes = vehicles.map((_, i) => ({
        vehicleIdx: i, stopIdx: [2 * i, 2 * i + 1], arrivals: [at(7, 30), at(8, 0)], startS: i === 0 ? at(5, 0) : at(7, 0), endS: at(8, 4),
      }));
      return { routes, unassignedIdx: [] };
    },
  };
  const osrm = {
    fromOne: async (_o, pts) => ({ durations: pts.map(() => 1800), distances: pts.map(() => 0) }),
    route: async (points) => ({
      distanceM: 1000 * (points.length - 1), durationS: 60 * (points.length - 1),
      legs: points.slice(1).map(() => ({ distanceM: 1000, durationS: 60 })), geometry: null,
    }),
  };
  const result = await runOptimization(req, { vroom, osrm, config });
  assert.equal(calls.length, 2, "eerst een snelle berekening, daarna de echte");
  assert.ok(calls[0].explorationLevel <= 2);
  assert.equal(calls[0].timeLimitS, 300);
  assert.deepEqual(calls[1].windows, [[at(5, 0), at(17, 0), true], [at(7, 0), at(19, 0), true], [at(7, 0), at(19, 0), true]]);
  assert.equal(result.summary.assigned, 6);

  const plain = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 3 }, stops: syntheticStops(6), options: { shiftStart: "07:00", maxRouteDurationS: 10 * 3600 } }, config);
  calls.length = 0;
  await runOptimization(plain, { vroom, osrm, config });
  assert.equal(calls.length, 1, "zonder vroege start volstaat één berekening");
  assert.deepEqual(calls[0].windows[0], [at(7, 0), at(16, 59), false], "terug naar het depot: een minuut marge voor de terugweg");
});

test("balans is een voorkeur: blijven er stops over door de balans, dan opnieuw zonder maximum per rit", async () => {
  const config = vroomOnly();
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: syntheticStops(6), options: { balanceTolerance: 0.2 } }, config);
  assert.equal(req.options.balanceTolerance, 0.2);
  const calls = [];
  const vroom = {
    solve: async ({ stops, vehicles, options }) => {
      calls.push(options.balanceTolerance);
      // Met balans passen maar 4 stops, zonder balans alle 6.
      const take = options.balanceTolerance == null ? stops.length : 4;
      const idx = Array.from({ length: take }, (_, i) => i);
      return { routes: [{ vehicleIdx: 0, stopIdx: idx, arrivals: idx.map((i) => 30_000 + i * 600), startS: 28_800, endS: 40_000 }], unassignedIdx: Array.from({ length: stops.length - take }, (_, i) => take + i) };
    },
  };
  const osrm = {
    route: async (points) => ({ distanceM: 1000 * (points.length - 1), durationS: 60 * (points.length - 1), legs: points.slice(1).map(() => ({ distanceM: 1000, durationS: 60 })), geometry: null }),
  };
  const result = await runOptimization(req, { vroom, osrm, config });
  assert.deepEqual(calls, [0.2, null]);
  assert.equal(result.summary.assigned, 6);
  assert.equal(result.summary.balanceRelaxed, 1);

  // Met een expliciet maximum per rit blijft dat maximum hard.
  const hard = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 2 }, stops: syntheticStops(6), options: { balanceTolerance: 0.2, maxStopsPerRoute: 4 } }, config);
  calls.length = 0;
  const r2 = await runOptimization(hard, { vroom, osrm, config });
  assert.deepEqual(calls, [0.2]);
  assert.equal(r2.summary.unassigned, 2);

  // null = geen balans.
  const none = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 2 }, stops: syntheticStops(6), options: { balanceTolerance: null } }, config);
  assert.equal(none.options.balanceTolerance, null);
  assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 2 }, stops: syntheticStops(2), options: { balanceTolerance: 3 } }, config), /balanceTolerance/);
});

test("kostentabel: depot-km wegen mee in de volgorde, niet in de km-grens", async () => {
  const fakeOsrm = { table: async (pts) => ({
    durations: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 600))),
    distances: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 10_000 + i + j))),
  }) };
  const vehicles = [{ start: DEPOT }, { start: DEPOT }];
  const m = await firstToLastMatrix(fakeOsrm, vehicles, syntheticStops(3), undefined, { zeroDepot: true, depotWeight: 0.5 });
  assert.equal(m.stopOffset, 1);
  assert.equal(m.distances[0][1], 0, "depotbeen telt niet voor max_distance");
  assert.equal(m.distances[1][0], 0);
  assert.equal(m.costs[0][1], Math.round(10_001 * 0.5), "depotbeen weegt mee in de kost");
  assert.equal(m.costs[1][0], Math.round(10_001 * 0.5));
  assert.equal(m.costs[1][2], 10_003, "tussen stops de echte meters");
  const plain = await firstToLastMatrix(fakeOsrm, vehicles, syntheticStops(3), undefined, { zeroDepot: false, depotWeight: null });
  assert.equal(plain.costs, null);
  assert.equal(plain.distances[0][1], 10_001);

  const config = baseConfig();
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: syntheticStops(3), options: { costMode: "distance", countDepotKm: false } }, config);
  assert.equal(req.options.depotKmWeight, 1, "standaard wegen de depot-km volledig");
  for (const bad of [-0.1, 1.5, "1", NaN]) {
    assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: syntheticStops(1), options: { depotKmWeight: bad } }, config), /depotKmWeight/);
  }

  let captured;
  const srv = http.createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => {
      captured = JSON.parse(body);
      rs.writeHead(200, { "content-type": "application/json" });
      rs.end(JSON.stringify({ code: 0, routes: [], unassigned: [], summary: {} }));
    });
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  try {
    const vconfig = baseConfig({ VROOM_URL: `http://127.0.0.1:${srv.address().port}` });
    const matrix = await firstToLastMatrix(fakeOsrm, req.vehicles, req.stops, undefined, { zeroDepot: true, depotWeight: 1 });
    await createVroomClient(vconfig).solve({ stops: req.stops, vehicles: req.vehicles, depot: req.depot, end: req.end, options: req.options, matrix });
    assert.equal(captured.vehicles[0].costs, undefined, "geen per_hour of per_km naast een eigen kostentabel");
    assert.ok(captured.matrices.car.costs && captured.matrices.car.durations);
    assert.equal(captured.matrices.car.distances, undefined, "zonder afstandsgrens geen afstandstabel");
    await createVroomClient(vconfig).solve({ stops: req.stops, vehicles: req.vehicles, depot: req.depot, end: req.end, options: { ...req.options, maxDistanceKm: 500, mode: "max_vehicles" }, matrix });
    assert.ok(captured.matrices.car.distances, "met een afstandsgrens wel");
    assert.deepEqual(captured.vehicles[0].costs, { fixed: 10_000_000 });
  } finally {
    srv.close();
  }
});

test("alle wagens: gebruikt VROOM er minder, dan opnieuw verdeeld zonder extra stops over te laten", async () => {
  const config = vroomOnly();
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 3 }, stops: syntheticStops(9), options: { costMode: "distance", countDepotKm: false, balanceTolerance: 0.2 } }, config);
  const calls = [];
  const solveWith = (spreadOk) => ({
    solve: async ({ stops, options }) => {
      calls.push(options.balanceTolerance);
      const use = options.balanceTolerance === 0 && spreadOk ? 3 : 2;
      const unassigned = options.balanceTolerance === 0 && !spreadOk ? [0] : [];
      const rest = stops.map((_, i) => i).filter((i) => !unassigned.includes(i));
      const routes = Array.from({ length: use }, (_, v) => {
        const idx = rest.filter((_, k) => k % use === v);
        return { vehicleIdx: v, stopIdx: idx, arrivals: idx.map((_, k) => 25_000 + k * 600), startS: 28_800, endS: 40_000 };
      });
      return { routes, unassignedIdx: unassigned };
    },
  });
  const osrm = {
    table: async (pts) => ({ durations: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 60))), distances: pts.map((_, i) => pts.map((__, j) => (i === j ? 0 : 1000))) }),
    route: async (points) => ({ distanceM: 1000 * (points.length - 1), durationS: 60 * (points.length - 1), legs: points.slice(1).map(() => ({ distanceM: 1000, durationS: 60 })), geometry: null }),
  };
  const spread = await runOptimization(req, { vroom: solveWith(true), osrm, config });
  assert.deepEqual(calls, [0.2, 0]);
  assert.equal(spread.summary.vehiclesUsed, 3);
  assert.equal(spread.summary.unassigned, 0);

  calls.length = 0;
  const kept = await runOptimization(req, { vroom: solveWith(false), osrm, config });
  assert.deepEqual(calls, [0.2, 0]);
  assert.equal(kept.summary.vehiclesUsed, 2, "niet verdelen als er dan een stop overblijft");
  assert.equal(kept.summary.unassigned, 0);

  // "Zo weinig mogelijk wagens" verdeelt niet.
  calls.length = 0;
  const few = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 3 }, stops: syntheticStops(9), options: { costMode: "distance", countDepotKm: false, mode: "max_vehicles" } }, config);
  await runOptimization(few, { vroom: solveWith(true), osrm, config });
  assert.deepEqual(calls, [0.1]);
});
