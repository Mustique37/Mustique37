import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { requestJson } from "../src/http.js";
import { createOsrmClient } from "../src/osrm.js";
import { createVroomClient } from "../src/vroom.js";
import { baseConfig, DEPOT } from "./helpers.js";

const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));

test("HTTP: herhaalt na een serverfout, stopt bij annuleren, en meldt een time-out", async () => {
  let hits = 0;
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits++;
      if (req.url === "/fout" && hits === 1) return res.writeHead(503).end("{}");
      if (req.url === "/traag") return;
      res.writeHead(req.url === "/weiger" ? 400 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify({ method: req.method, body: body ? JSON.parse(body) : null, type: req.headers["content-type"] ?? null }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const ok = await requestJson("vroom", `${url}/fout`, { method: "POST", body: { naam: "é" }, retries: 1 });
    assert.equal(hits, 2);
    assert.deepEqual(ok, { status: 200, data: { method: "POST", body: { naam: "é" }, type: "application/json" } });
    assert.equal((await requestJson("osrm", `${url}/weiger`)).status, 400, "een 4xx wordt niet herhaald");
    assert.equal(hits, 3);
    hits = 0;
    await assert.rejects(requestJson("vroom", `${url}/traag`, { timeoutMs: 1000, retries: 2, retryTimeout: false }), (e) => e.code === "upstream_timeout" && e.retryable);
    assert.equal(hits, 1, "na een time-out niet opnieuw als de andere kant nog kan rekenen");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    await assert.rejects(requestJson("vroom", `${url}/traag`, { signal: stop.signal }), (e) => e.code === "cancelled");
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
  await assert.rejects(requestJson("vroom", url, { retries: 0 }), (e) => e.code === "upstream_unreachable");
});

test("HTTP: een half antwoord of een verbinding die uitblijft, houdt een opdracht niet op", { timeout: 20_000 }, async () => {
  const open = new Set();
  const half = net.createServer((s) => s.once("data", () => s.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\n{"a"', () => s.destroy())).on("error", () => {}));
  // Aanvaardt de verbinding, maar werkt de beveiliging nooit af.
  const silent = net.createServer((s) => open.add(s.on("error", () => {})));
  try {
    const slow = { retries: 0, timeoutMs: 15_000 };
    await assert.rejects(requestJson("osrm", `http://127.0.0.1:${await listen(half)}`, slow), (e) => e.code === "upstream_unreachable");
    await assert.rejects(requestJson("vroom", `https://127.0.0.1:${await listen(silent)}`, { ...slow, connectMs: 100 }), (e) => e.code === "upstream_unreachable");
  } finally {
    for (const s of open) s.destroy();
    half.close();
    silent.close();
  }
});

test("OSRM: een grote tabel komt in stukken, hoogstens drie tegelijk, en een paar zonder weg telt nooit als 0", async () => {
  let busy = 0;
  let most = 0;
  let requests = 0;
  let fail = false;
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://osrm");
    const n = decodeURIComponent(url.pathname).split("/").at(-1).split(";").length;
    const rows = url.searchParams.get("sources")?.split(";").map(Number) ?? [...Array(n).keys()];
    requests++;
    most = Math.max(most, ++busy);
    await new Promise((r) => setTimeout(r, 20));
    busy--;
    if (fail && rows[0] > 0) return res.writeHead(400).end(JSON.stringify({ code: "InvalidQuery" }));
    // Punt 2 ligt aan geen enkele weg.
    const table = (f) => rows.map((a) => Array.from({ length: n }, (_, b) => (a !== b && (a === 2 || b === 2) ? null : f * (100 * a + b) + 0.4)));
    res.end(JSON.stringify({ code: "Ok", durations: table(1), distances: table(10) }));
  });
  try {
    const config = baseConfig({ OSRM_URL: `http://127.0.0.1:${await listen(srv)}` });
    const points = Array.from({ length: 11 }, (_, i) => ({ lat: 50 + i / 100, lng: 4 }));
    const { durations, distances } = await createOsrmClient(config, { tablePairs: 25 }).table(points);
    assert.equal(requests, 6, "twee rijen van elf punten per aanvraag");
    assert.equal(most, 3);
    for (let a = 0; a < 11; a++) {
      for (let b = 0; b < 11; b++) {
        const none = a !== b && (a === 2 || b === 2);
        assert.equal(durations[a][b], none ? 864_000 : 100 * a + b);
        assert.equal(distances[a][b], none ? 10_000_000 : 1000 * a + 10 * b);
      }
    }
    requests = 0;
    assert.deepEqual((await createOsrmClient(config).table(points)).distances, distances, "in één keer komt hetzelfde uit");
    assert.equal(requests, 1);
    fail = true;
    await assert.rejects(createOsrmClient(config, { tablePairs: 25 }).table(points), (e) => e.code === "routing_failed");
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("OSRM: de weglijn is vereenvoudigd, of volgt op vraag elke bocht, ook over de delen van een lange route heen", async () => {
  const asked = [];
  let long = 0;
  // Elk traject maakt halfweg een bocht van ruim 100 meter en heeft een punt van een meter naast de weg.
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, "http://osrm");
    asked.push(url.searchParams.get("overview"));
    const pts = decodeURIComponent(url.pathname).split("/").at(-1).split(";").map((p) => p.split(",").map(Number));
    const line = pts.slice(1).flatMap(([lng, lat], i) => [[lng + 0.00031, pts[i][1] + 0.001], [lng + 0.0015, pts[i][1] + 0.005], [lng, lat]]);
    const routes = [{ legs: pts.slice(1).map(() => ({ distance: 1000, duration: 60 })), ...(url.searchParams.get("geometries") ? { geometry: { coordinates: [...Array(long).fill(pts[0]), pts[0], ...line] } } : {}) }];
    res.end(JSON.stringify({ code: "Ok", routes }));
  });
  try {
    const osrm = createOsrmClient({ ...baseConfig({ OSRM_URL: `http://127.0.0.1:${await listen(srv)}` }), osrmMaxRoutePoints: 3 });
    const points = Array.from({ length: 5 }, (_, i) => ({ lat: 50 + i / 100, lng: 4 }));
    assert.equal((await osrm.route(points)).geometry, null);
    const simple = await osrm.route(points, { includeGeometry: true });
    assert.equal(simple.geometry.length, 13, "ongewijzigd zoals OSRM ze geeft, en het punt tussen twee delen telt één keer");
    const full = await osrm.route(points, { includeGeometry: true, fullGeometry: true });
    assert.deepEqual(full.geometry, simple.geometry.filter((_, i) => i % 3 !== 1), "alleen het punt dat niets toevoegt, valt weg");
    assert.deepEqual([full.distanceM, full.durationS, full.legs.length], [4000, 240, 4]);
    assert.deepEqual(asked, ["false", "false", "simplified", "simplified", "full", "full"]);
    long = 200_000;
    assert.ok((await osrm.route(points, { includeGeometry: true })).geometry.length > 2 * long, "een zeer lange lijn komt volledig aan");
    assert.ok((await osrm.route(points, { includeGeometry: true, fullGeometry: true })).geometry.length < 20);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("VROOM: na een time-out niet dezelfde berekening ernaast starten", async () => {
  let requests = 0;
  const srv = http.createServer(() => requests++);
  try {
    const vroom = createVroomClient({ ...baseConfig({ VROOM_URL: `http://127.0.0.1:${await listen(srv)}` }), vroomTimeoutMs: 1000 });
    const job = { stops: [{ ...DEPOT, serviceS: 60, parcels: 1 }], vehicles: [{ start: DEPOT, shiftStart: 0, shiftEnd: 86_340, capacity: null }], depot: DEPOT, end: "depot", options: {} };
    await assert.rejects(vroom.solve(job), (e) => e.code === "upstream_timeout");
    assert.equal(requests, 1);
    const started = Date.now();
    await assert.rejects(vroom.solve({ ...job, waitMs: 50 }), (e) => e.code === "upstream_timeout");
    assert.ok(Date.now() - started < 900, "korter wachten dan de grens van de dienst");
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
