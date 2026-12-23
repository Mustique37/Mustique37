import assert from "node:assert/strict";
import test from "node:test";
import { UpstreamError } from "../src/http.js";
import { runOptimization } from "../src/optimizer.js";
import { departureS, hopeless, refineZone, searchBudgetMs, searchObstacle, solutionProblem, zoneProblem } from "../src/refine.js";
import { buildProblem } from "../src/search.js";
import { normalizeOptimizeRequest } from "../src/validate.js";
import { at, baseConfig, DEPOT, fakeOsrm, meters, poorVroom, seconds, townStops } from "./helpers.js";

test("vertrekuur: startregel met marge, eerste leveruur, hele minuten", () => {
  const options = { earlyStart: [{ startS: at(5), minDriveS: 7200 }, { startS: at(6), minDriveS: 3600 }], firstDeliveryS: at(7) };
  assert.equal(departureS(1800, options, at(7)), at(7));
  assert.equal(departureS(3630, options, at(7)), at(7), "net aan de grens: het gewone uur, want de route kan iets korter uitvallen");
  assert.equal(departureS(3700, options, at(7)), at(6));
  assert.equal(departureS(7300, options, at(7)), at(5));
  // Eerste levering pas om 08:00: later vertrekken in plaats van bij de klant te wachten.
  const late = { earlyStart: [], firstDeliveryS: at(8) };
  assert.equal(departureS(1810, late, at(7)), at(7, 30));
  assert.equal(departureS(5000, late, at(7)), at(7));
  assert.equal(departureS(100, { earlyStart: [], firstDeliveryS: null }, at(7)), at(7));
});

test("de zoekmotor bewaakt elke grens, en de controle op de tabellen vindt elke overtreding", async () => {
  const config = baseConfig();
  const stops = townStops(60, 9);
  const request = (options, extra = {}) =>
    normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 6 }, stops, ...extra, options: { shiftStart: "07:00", shiftEnd: "23:59", defaultServiceS: 240, searchTimeS: 1, ...options } }, config);
  const cases = [
    { costMode: "distance", countDepotKm: false, maxFirstToLastKm: 60 },
    { costMode: "distance", maxDistanceKm: 400, balanceTolerance: 0.5 },
    { costMode: "time", maxDrivingTimeS: 14_400, maxStopsPerRoute: 12 },
    { costMode: "time", maxRouteDurationS: 6 * 3600, earlyStart: [{ start: "05:00", minDriveMinutes: 60 }, { start: "06:00", minDriveMinutes: 40 }], firstDeliveryAt: "07:00" },
    { costMode: "distance", countDepotKm: false, mode: "max_vehicles", maxRouteDurationS: 7 * 3600 },
    { costMode: "distance", countDepotKm: false, balanceTolerance: null, vehicleCapacity: 11 },
  ];
  for (const [i, options] of cases.entries()) {
    const check = async (end) => {
      // Met een terugrit is er meer rijtijd nodig voor dezelfde stops.
      const req = request({ ...options, ...(options.maxDrivingTimeS && end === "depot" ? { maxDrivingTimeS: 28_800 } : {}) }, { end });
      const result = await runOptimization(req, { vroom: poorVroom(), osrm: fakeOsrm, config });
      const name = `geval ${i} ${end}`;
      assert.equal(result.summary.engine, "vroom+search", name);
      assert.ok(result.summary.unassigned <= 2, `${name}: ${result.summary.unassigned} zonder rit`);
      const byId = new Map(req.stops.map((s) => [s.id, s]));
      for (const r of result.routes) {
        const inner = r.stops.slice(1).reduce((s, x) => s + x.legDistanceM, 0);
        if (options.maxFirstToLastKm) assert.ok(inner <= options.maxFirstToLastKm * 1000, name);
        if (options.maxDistanceKm) assert.ok(r.distanceM <= options.maxDistanceKm * 1000, name);
        if (options.maxDrivingTimeS) assert.ok(r.drivingS <= req.options.maxDrivingTimeS, name);
        if (options.maxStopsPerRoute) assert.ok(r.stopCount <= options.maxStopsPerRoute, name);
        if (options.vehicleCapacity) assert.ok(r.parcelCount <= options.vehicleCapacity, name);
        if (options.maxRouteDurationS) assert.ok(r.durationS <= options.maxRouteDurationS, name);
        const [h, m] = r.startTime.split(":").map(Number);
        const start = at(h, m);
        assert.equal(r.stops[0].arrivalS, start + Math.round(seconds(DEPOT, byId.get(r.stops[0].id))), `${name}: vertrek op een hele minuut`);
        if (start < at(7)) assert.ok(options.earlyStart?.some((e) => e.start <= r.startTime && r.depotToFirstS >= e.minDriveMinutes * 60), name);
        if (options.firstDeliveryAt) assert.ok(r.stops[0].arrivalS >= at(7), name);
        r.stops.slice(1).forEach((x, k) => assert.ok(x.arrivalS >= r.stops[k].arrivalS + byId.get(r.stops[k].id).serviceS, name));
      }
    };
    await Promise.all(["last_stop", "depot"].map(check));
  }

  const req = request({ costMode: "distance", countDepotKm: false });
  const matrix = { ...(await fakeOsrm.table([DEPOT, ...req.stops])), costs: null, startIndex: req.vehicles.map(() => 0), stopOffset: 1 };
  const zone = { stops: req.stops, vehicles: req.vehicles, end: "last_stop", options: req.options, matrix };
  const warm = await poorVroom().solve({ stops: req.stops, vehicles: req.vehicles, options: req.options });
  const good = await refineZone({ ...zone, warm, ms: 500, threads: 2 });
  assert.equal(solutionProblem(good.routes, good.unassignedIdx, zone), null);
  const first = good.routes[0];
  const wrong = (routes, options = {}, lost = good.unassignedIdx) => solutionProblem(routes, lost, { ...zone, options: { ...zone.options, ...options } });
  assert.match(wrong(good.routes.slice(1)), /ontbreekt/);
  assert.match(wrong([first, ...good.routes]), /dubbel/);
  assert.match(wrong(good.routes.map((r) => ({ ...r, vehicleIdx: 0 }))), /twee ritten/);
  assert.match(wrong([{ ...first, endS: first.endS + 1 }, ...good.routes.slice(1)]), /einduur/);
  assert.match(wrong([{ ...first, arrivals: first.arrivals.map((a) => a + 1) }, ...good.routes.slice(1)]), /aankomsttijd/);
  assert.match(wrong(good.routes, { maxRouteDurationS: 1800 }), /te lang/);
  assert.match(wrong(good.routes, { maxDrivingTimeS: 600 }), /rijtijd/);
  assert.match(wrong(good.routes, { maxFirstToLastKm: 1 }), /km/);
  assert.match(wrong(good.routes, { maxStopsPerRoute: 1 }), /stops/);
  assert.match(wrong(good.routes, { firstDeliveryS: at(20) }), /te vroeg/);
});

test("verdeling op werktijd: ook met 0 minuten per stop krijgt niemand veel meer werk", async () => {
  const config = baseConfig();
  const stops = townStops(150, 5);
  const req = normalizeOptimizeRequest(
    { depot: DEPOT, end: "last_stop", vehicles: { count: 6 }, stops, options: { defaultServiceS: 0, extraParcelS: 0, balanceTolerance: 0.2, costMode: "distance", countDepotKm: false, searchTimeS: 3 } },
    config,
  );
  assert.equal(req.options.balanceServiceS, 300);
  const calls = [];
  const progress = [];
  const result = await runOptimization(req, { vroom: poorVroom(calls), osrm: fakeOsrm, config, onProgress: (p) => progress.push(p) });
  assert.equal(result.summary.assigned, 150);
  assert.equal(result.summary.vehiclesUsed, 6);
  assert.deepEqual(calls, [{ explorationLevel: 2, timeLimitS: 60, tables: true }], "VROOM geeft alleen een snel vertrekpunt");
  const work = result.routes.map((r) => r.drivingS + 300 * r.stopCount);
  const average = work.reduce((s, v) => s + v, 0) / 6;
  assert.ok(Math.max(...work) <= average * 1.25 && Math.min(...work) >= average * 0.75, work.map((w) => Math.round(w / 60)).join(" "));
  assert.ok(result.summary.searchIterations > 0 && result.summary.longestRouteS >= result.summary.shortestRouteS);
  assert.ok(progress.some((p) => /^Ritten verbeteren, nu [\d.]+ km$/.test(p.message)));
  assert.ok(progress.every((p, i) => i === 0 || p.percent >= progress[i - 1].percent), "de voortgang gaat nooit achteruit");
});

test("een lichte rit rijdt niet om: elke rit staat in de kortste volgorde, ook met een strenge verdeling", async () => {
  const config = baseConfig();
  const stops = townStops(40, 23);
  const byId = new Map(stops.map((s) => [s.id, s]));
  for (const costMode of ["distance", "time"]) {
    const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 7 }, stops, options: { costMode, balanceTolerance: 0.05, defaultServiceS: 300, searchTimeS: 2 } }, config);
    const result = await runOptimization(req, { vroom: poorVroom(), osrm: fakeOsrm, config });
    assert.equal(result.summary.vehiclesUsed, 7);
    const leg = costMode === "time" ? (a, b) => Math.round(seconds(a, b)) : (a, b) => Math.round(meters(a, b));
    for (const r of result.routes) {
      const list = r.stops.map((x) => byId.get(x.id));
      const length = (l) => l.reduce((sum, x, k) => sum + leg(k ? l[k - 1] : DEPOT, x), 0);
      let best = Infinity;
      const walk = (last, left, sum) => {
        if (sum >= best) return;
        if (!left.length) best = sum;
        left.forEach((x, k) => walk(x, [...left.slice(0, k), ...left.slice(k + 1)], sum + leg(last, x)));
      };
      walk(DEPOT, list, 0);
      assert.equal(length(list), best, `${costMode}: rit met ${list.length} stops`);
    }
  }
});

test("iedereen rijdt, ook met een ruime speling, behalve als er minder stops dan wagens zijn", async () => {
  const config = baseConfig();
  const plan = async (n, count, options) => {
    const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count }, stops: townStops(n, 31), options: { defaultServiceS: 300, searchTimeS: 2, ...options } }, config);
    const { summary } = await runOptimization(req, { vroom: poorVroom(), osrm: fakeOsrm, config });
    assert.equal(summary.assigned, n);
    return summary;
  };
  for (const costMode of ["distance", "time"]) {
    for (const balanceTolerance of [0.2, 1, null]) assert.equal((await plan(30, 14, { costMode, balanceTolerance })).vehiclesUsed, 14, `${costMode} ${balanceTolerance}`);
    const small = await plan(5, 14, { costMode });
    assert.ok(small.vehiclesUsed <= 3, `${small.vehiclesUsed} ritten voor 5 stops`);
  }
});

test("zo weinig mogelijk wagens: minder ritten dan het vertrekpunt, binnen de werkdag", async () => {
  const config = baseConfig();
  const stops = townStops(80, 11);
  const req = normalizeOptimizeRequest(
    { depot: DEPOT, end: "last_stop", vehicles: { count: 12 }, stops, options: { mode: "max_vehicles", costMode: "distance", countDepotKm: false, defaultServiceS: 300, maxRouteDurationS: 8 * 3600, searchTimeS: 4 } },
    config,
  );
  const result = await runOptimization(req, { vroom: poorVroom(), osrm: fakeOsrm, config });
  assert.equal(result.summary.assigned, 80);
  assert.ok(result.summary.vehiclesUsed <= 3, `${result.summary.vehiclesUsed} ritten`);
  assert.ok(result.routes.every((r) => r.durationS <= 8 * 3600));
});

test("zonder zoekmotor: eigen tijdvensters, verschillende vertrekuren, te weinig stops of uitgeschakeld", () => {
  const config = baseConfig();
  const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 2 }, stops: townStops(5), options: { firstDeliveryAt: "08:00" } }, config);
  const base = { stops: req.stops, vehicles: req.vehicles, options: req.options, config };
  assert.equal(searchObstacle(base), null);
  assert.match(searchObstacle({ ...base, config: baseConfig({ SEARCH_ENABLED: "0" }) }), /uitgeschakeld/);
  assert.match(searchObstacle({ ...base, options: { ...req.options, searchTimeS: 0 } }), /uitgeschakeld/);
  assert.match(searchObstacle({ ...base, stops: req.stops.slice(0, 2) }), /te weinig/);
  assert.match(searchObstacle({ ...base, config: baseConfig({ SEARCH_MAX_STOPS: "4" }) }), /te veel/);
  assert.match(searchObstacle({ ...base, stops: req.stops.map((s, i) => (i ? s : { ...s, timeWindow: [at(9), at(10)] })) }), /tijdvenster/);
  const mixed = [{ ...req.vehicles[0], shiftStart: at(6) }, req.vehicles[1]];
  assert.match(searchObstacle({ ...base, vehicles: mixed }), /vertrekuren/);
  assert.equal(searchObstacle({ ...base, vehicles: mixed, options: { ...req.options, firstDeliveryS: null } }), null);
  for (const bad of [{ searchTimeS: -1 }, { searchTimeS: 601 }, { balanceServiceS: 4000 }]) {
    assert.throws(() => normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: townStops(1), options: bad }, config), /searchTimeS|balanceServiceS/);
  }
  assert.throws(() => baseConfig({ SEARCH_THREADS: "0" }), /SEARCH_THREADS/);
});

test("zoektijd: volgens het niveau, verdeeld over de zones, kort voor één rit", () => {
  const level = (explorationLevel, searchTimeS = null) => ({ explorationLevel, searchTimeS });
  assert.equal(searchBudgetMs(level(5), 550), 165_000);
  assert.equal(searchBudgetMs(level(5), 3000), 300_000);
  assert.ok(searchBudgetMs(level(4), 550) < searchBudgetMs(level(5), 550));
  assert.ok(searchBudgetMs(level(2), 550) < searchBudgetMs(level(3), 550));
  assert.equal(searchBudgetMs(level(5), 500, 2000), 75_000, "vier zones delen de tijd");
  assert.equal(searchBudgetMs(level(5), 30, 550, 1), 1800);
  assert.equal(searchBudgetMs(level(0), 3), 300);
  assert.equal(searchBudgetMs(level(5, 10), 550), 10_000);
});

test("wagens met een eigen vertrekpunt en een eigen werkdag", async () => {
  const config = baseConfig();
  const stops = townStops(40, 21);
  const vehicles = [
    { id: "a", start: { lat: 51.05, lng: 3.72 }, shiftEnd: "20:00" },
    { id: "b", start: { lat: 50.7, lng: 5.1 }, shiftStart: "09:00" },
    { id: "c", start: { lat: 50.7, lng: 5.1 }, capacity: 9 },
  ];
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "depot", vehicles, stops, options: { shiftStart: "07:00", shiftEnd: "22:00", searchTimeS: 1, balanceTolerance: 0.5 } }, config);
  const result = await runOptimization(req, { vroom: poorVroom(), osrm: fakeOsrm, config });
  assert.equal(result.summary.engine, "vroom+search");
  assert.equal(result.summary.assigned, 40);
  const by = new Map(result.routes.map((r) => [r.vehicleId, r]));
  assert.equal(by.get("b").startTime, "09:00");
  assert.equal(by.get("a").startTime, "07:00");
  assert.ok(by.get("c").parcelCount <= 9);
  assert.ok(by.get("a").endTime <= "20:00");
});

test("onbereikbare stop: gemeld zonder rit, de rest blijft gepland", async () => {
  const config = baseConfig();
  const stops = townStops(12, 4);
  const osrm = {
    ...fakeOsrm,
    table: async (pts) => {
      const t = await fakeOsrm.table(pts);
      for (let i = 0; i < pts.length; i++) {
        if (i === 5) continue;
        t.durations[i][5] = t.durations[5][i] = 864_000;
        t.distances[i][5] = t.distances[5][i] = 10_000_000;
      }
      return t;
    },
  };
  const vroom = {
    solve: async ({ stops: list, vehicles }) => ({
      routes: vehicles.map((_, v) => ({ vehicleIdx: v, stopIdx: list.map((_, i) => i).filter((i) => i !== 4 && i % 2 === v), arrivals: [], startS: 0, endS: 0 })),
      unassignedIdx: [4],
    }),
  };
  for (const costMode of ["distance", "time"]) {
    const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops, options: { costMode, searchTimeS: 1 } }, config);
    const result = await runOptimization(req, { vroom, osrm, config });
    assert.deepEqual(result.unassigned.map((u) => u.id), ["s4"]);
    assert.equal(result.summary.engine, "vroom+search");
  }
});

test("lukt de zoekmotor niet, dan rekent VROOM het volledig uit", async () => {
  const config = baseConfig();
  const lines = [];
  const log = { info() {}, warn: (m) => lines.push(m), error: (m) => lines.push(m) };
  const options = { explorationLevel: 5, timeLimitS: 900, searchTimeS: 1 };
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: townStops(10, 8), options }, config);
  const broken = { ...fakeOsrm, table: async (pts) => ({ durations: [], distances: pts.map(() => pts.map(() => 1000)) }) };
  const tableFails = (code) => ({ ...fakeOsrm, table: async () => Promise.reject(new UpstreamError("osrm", "geen tabel", { code })) });
  const noTable = tableFails("routing_failed");
  const cases = [
    ["fout in de zoekmotor", broken, config, [2, undefined]],
    ["geen rekendraad", fakeOsrm, { ...config, searchThreads: NaN }, [2, undefined]],
    ["geen afstandstabel", noTable, config, [undefined]],
  ];
  for (const [name, osrm, conf, levels] of cases) {
    const calls = [];
    const seen = [];
    const result = await runOptimization(req, { vroom: poorVroom(calls), osrm, config: conf, log, onProgress: (p) => seen.push(p) });
    assert.equal(result.summary.engine, "vroom", name);
    assert.ok(seen.find((p) => p.message === "Ritten berekenen").remainingS <= 2, "zonder de tijd van de zoekmotor die niet meer komt");
    assert.equal(result.summary.assigned, 10, name);
    assert.deepEqual(calls.map((c) => c.explorationLevel), levels, name);
    assert.deepEqual(calls.map((c) => c.tables), levels.map(() => osrm !== noTable), "VROOM krijgt de tabellen mee als ze er zijn");
    assert.ok(calls.at(-1).timeLimitS <= 840 && calls.at(-1).timeLimitS > 800, "nooit langer dan de totale rekentijd");
  }
  assert.deepEqual(lines, ["zoekmotor mislukt"]);

  // Is OSRM weg, dan kan VROOM ook niets: meteen melden wat er scheelt.
  for (const code of ["upstream_timeout", "upstream_unreachable"]) {
    const calls = [];
    await assert.rejects(runOptimization(req, { vroom: poorVroom(calls), osrm: tableFails(code), config }), (e) => e.code === code && e.service === "osrm");
    assert.equal(calls.length, 0);
  }

  const stop = new AbortController();
  const slow = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: townStops(60), options: { searchTimeS: 60 } }, config);
  setTimeout(() => stop.abort(), 200);
  await assert.rejects(runOptimization(slow, { vroom: poorVroom(), osrm: fakeOsrm, config, signal: stop.signal }), (e) => e.code === "cancelled");
});

test("plant VROOM binnen de grenzen meer stops in, dan gaat dat plan niet verloren", async () => {
  const config = baseConfig();
  // Vier stops op één lijn, samen 59,95 km: onder de grens van 60 km, maar binnen onze marge van 100 m.
  const stops = [0.1, 0.2, 0.3, 59_950 / 144_300].map((d, i) => ({ id: `s${i}`, lat: DEPOT.lat - d, lng: DEPOT.lng, parcels: 1 }));
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 1 }, stops, options: { costMode: "distance", maxDistanceKm: 60, searchTimeS: 1 } }, config);
  // De volledige berekening van VROOM plant alles in, minder dan de snelle, of valt uit.
  for (const later of [4, 1, null]) {
    let calls = 0;
    const vroom = {
      solve: async () => {
        const count = calls++ ? later : 4;
        if (count === null) throw new UpstreamError("vroom", "VROOM antwoordt niet", { code: "upstream_unreachable", retryable: true });
        const stopIdx = [0, 1, 2, 3].slice(0, count);
        return { routes: [{ vehicleIdx: 0, stopIdx, arrivals: stopIdx.map(() => 0), startS: 0, endS: 0 }], unassignedIdx: [0, 1, 2, 3].slice(count) };
      },
    };
    const result = await runOptimization(req, { vroom, osrm: fakeOsrm, config });
    assert.ok(calls >= 2, "VROOM rekent het ook volledig uit");
    assert.equal(result.summary.engine, "vroom");
    assert.equal(result.summary.assigned, 4);
    assert.ok(result.routes[0].distanceM <= 60_000);
  }
});

test("de km-grens op de echte weg geldt ook voor ritten van VROOM alleen", async () => {
  const config = baseConfig();
  // Elke stop ligt 7 tot 14 km voorbij de vorige. Het laatste traject is op de weg 3 km langer dan in de tabel.
  const stops = [0.05, 0.1, 0.15, 0.25].map((d, i) => ({ id: `s${i}`, lat: DEPOT.lat - d, lng: DEPOT.lng, parcels: 1, serviceS: 300 }));
  const osrm = {
    ...fakeOsrm,
    route: async (pts) => {
      const { legs, durationS } = await fakeOsrm.route(pts);
      legs.forEach((l, k) => (l.distanceM += pts[k].lat === stops[2].lat && pts[k + 1].lat === stops[3].lat ? 3000 : 0));
      return { legs, durationS, distanceM: legs.reduce((s, l) => s + l.distanceM, 0), geometry: null };
    },
  };
  const make = (lists, end) => ({
    routes: lists.map((stopIdx, vehicleIdx) => {
      let t = at(8);
      let prev = DEPOT;
      const arrivals = stopIdx.map((i) => {
        const begin = (t += Math.round(seconds(prev, stops[i])));
        t += 300;
        prev = stops[i];
        return begin;
      });
      return { vehicleIdx, stopIdx: [...stopIdx], arrivals, startS: at(8), endS: end === "depot" ? t + Math.round(seconds(prev, DEPOT)) : t };
    }),
    unassignedIdx: [],
  });
  for (const [end, limit] of [["last_stop", { maxFirstToLastKm: 30 }], ["depot", { maxDistanceKm: 74 }]]) {
    for (const [learns, assigned] of [[true, 4], [false, 3]]) {
      let calls = 0;
      const vroom = { solve: async () => make(calls++ && learns ? [[0, 1, 2], [3]] : [[0, 1, 2, 3]], end) };
      const req = normalizeOptimizeRequest({ depot: DEPOT, end, vehicles: { count: 2 }, stops, options: { mode: "max_vehicles", costMode: "distance", searchTimeS: 0, ...limit } }, config);
      const result = await runOptimization(req, { vroom, osrm, config });
      assert.equal(calls, 2, "VROOM rekent één keer opnieuw met de juiste km");
      assert.equal(result.summary.assigned, assigned);
      assert.equal(result.unassigned.length, 4 - assigned);
      for (const r of result.routes) {
        assert.ok(limit.maxDistanceKm ? r.distanceM <= 74_000 : r.firstToLastM <= 30_000, `${r.distanceM} ${r.firstToLastM}`);
        assert.ok(Math.abs(r.durationS - r.drivingS - r.serviceS) <= 5, "het einduur volgt de ingekorte rit");
      }
    }
  }
});

test("een zwijgende VROOM houdt maar één zone op, en gelijkende id's halen de ritten niet door elkaar", async () => {
  const config = baseConfig();
  let waits = 0;
  const silent = { solve: async () => { waits++; throw new UpstreamError("vroom", "VROOM zwijgt", { code: "upstream_timeout", retryable: true }); } };
  const zones = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 6 }, stops: townStops(180), options: { clusterMaxStops: 60, searchTimeS: 2 } }, config);
  const result = await runOptimization(zones, { vroom: silent, osrm: fakeOsrm, config });
  assert.ok(result.summary.clusters >= 3);
  assert.equal(result.summary.assigned, 180);
  assert.equal(waits, 1);

  const stops = [{ id: "b|c", lat: DEPOT.lat - 0.05, lng: DEPOT.lng, parcels: 1 }, { id: "c", lat: DEPOT.lat - 0.4, lng: DEPOT.lng, parcels: 1 }];
  const pair = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: [{ id: "a" }, { id: "a|b" }], stops }, config);
  const { routes } = await runOptimization(pair, { vroom: poorVroom(), osrm: fakeOsrm, config });
  assert.deepEqual(routes.map((r) => r.distanceM), stops.map((s) => Math.round(meters(DEPOT, s))));
});

test("de km-grens geldt op de echte weg, ook als de tabel van OSRM een korter traject geeft", async () => {
  const config = baseConfig();
  const stops = [0.05, 0.1, 0.15, 0.25].map((d, i) => ({ id: `s${i}`, lat: DEPOT.lat - d, lng: DEPOT.lng, parcels: 1 }));
  const longer = (a, b) => (a.lat === stops[2].lat && b.lat === stops[3].lat ? 3000 : 0);
  let measured = 0;
  const osrm = {
    ...fakeOsrm,
    route: async (pts) => {
      measured++;
      const { legs, durationS } = await fakeOsrm.route(pts);
      legs.forEach((l, k) => (l.distanceM += longer(pts[k], pts[k + 1])));
      return { legs, durationS, distanceM: legs.reduce((s, l) => s + l.distanceM, 0), geometry: null };
    },
  };
  // Volgens de tabel past alles in één rit van 28,9 km; op de weg is die rit 31,9 km.
  for (const costMode of ["distance", "time"]) {
    const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops, options: { mode: "max_vehicles", costMode, maxFirstToLastKm: 30, searchTimeS: 1 } }, config);
    const lines = [];
    const seen = [];
    const result = await runOptimization(req, { vroom: poorVroom(), osrm, config, log: { info: (m) => lines.push(m), warn: (m) => lines.push(m) }, onProgress: (p) => seen.push(p) });
    assert.equal(result.summary.assigned, 4);
    assert.ok(seen.some((p) => p.message === "Ritten binnen de km-grens brengen" && p.remainingS >= 1), "de extra ronde staat in de voortgang");
    assert.ok(result.routes.every((r) => r.firstToLastM <= 30_000), result.routes.map((r) => r.firstToLastM).join(" "));
    assert.ok(lines.some((l) => l.startsWith("rit boven de km-grens")), lines.join(", "));
  }
  // Zonder km-grens is er niets na te meten: één aanvraag per rit.
  measured = 0;
  const free = await runOptimization(normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops, options: { searchTimeS: 1 } }, config), { vroom: poorVroom(), osrm, config });
  assert.equal(measured, free.routes.length);
});

test("krappe dag: zoveel mogelijk stops, ook met een vroege start en een maximale werkduur", async () => {
  const config = baseConfig();
  const stops = townStops(120, 17);
  const options = { shiftStart: "07:00", shiftEnd: "23:59", defaultServiceS: 600, costMode: "distance", countDepotKm: false, maxRouteDurationS: 6 * 3600, searchTimeS: 3, earlyStart: [{ start: "05:00", minDriveMinutes: 60 }] };
  // VROOM kent de werkduur niet in zijn eerste berekening en zegt dat alles past.
  const run = (count, extra = {}) => runOptimization(normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count }, stops, options: { ...options, ...extra } }, config), { vroom: poorVroom(), osrm: fakeOsrm, config });
  const [short, few] = await Promise.all([run(4), run(12, { mode: "max_vehicles" })]);
  assert.equal(short.summary.engine, "vroom+search");
  assert.ok(short.summary.unassigned > 0 && short.routes.every((r) => r.durationS <= 6 * 3600));
  // Elke rit is vol: er past geen enkele stop meer bij met een omweg van een paar minuten.
  assert.ok(short.routes.every((r) => r.durationS >= 5.5 * 3600), short.routes.map((r) => r.durationS).join(" "));
  assert.equal(few.summary.unassigned, 0);
  const least = Math.ceil(few.routes.reduce((s, r) => s + r.durationS, 0) / (6 * 3600));
  assert.ok(few.summary.vehiclesUsed <= least + 1, `${few.summary.vehiclesUsed} ritten, minstens ${least}`);
});

test("een stop is pas kansloos als ook de weg langs andere stops te lang is", () => {
  // Van het vertrekpunt naar stop 2 is de snelste weg 150 km, maar langs stop 1 is het 140 km. Terug is alles 100 km.
  const km = [[0, 60, 150], [100, 0, 80], [100, 80, 0]];
  const count = (maxDist, closed) => hopeless(buildProblem({ V: 2, closed, cost: km, time: km, dist: km, service: [0, 0, 0], maxDist, maxWork: 1000 }));
  assert.deepEqual([139, 140, 150].map((limit) => count(limit, false)), [1, 0, 0]);
  assert.deepEqual([159, 160, 239, 240].map((limit) => count(limit, true)), [2, 1, 1, 0]);

  // Die omweg zoeken kost veel rekenwerk per vertrekpunt en legt de hele dienst stil: alleen als het rechtstreeks te ver is.
  const spots = Array.from({ length: 60 }, (_, i) => [i % 8, Math.floor(i / 8)]);
  const grid = spots.map((a) => spots.map((b) => 10 * (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]))));
  const own = Array.from({ length: 20 }, (_, r) => r);
  const p = buildProblem({ S: 20, V: 20, start: own, cost: grid, time: grid, dist: grid, service: new Array(60).fill(0), maxDist: 150, maxWork: 1000 });
  let reads = 0;
  const counted = (table) => new Proxy(table, { get: (t, k) => (reads++, t[k]) });
  assert.equal(hopeless({ ...p, dist: counted(p.dist), distT: counted(p.distT) }), 0);
  assert.ok(reads <= 40 * 20, `${reads} keer in de tabel gekeken voor 40 stops`);
});

test("valt VROOM uit, dan maakt de zoekmotor de planning van nul", async () => {
  const config = baseConfig();
  const down = { solve: async () => { throw new UpstreamError("vroom", "VROOM antwoordt niet", { code: "upstream_unreachable", retryable: true }); } };
  for (const options of [{ balanceTolerance: 0.3 }, { mode: "max_vehicles", maxRouteDurationS: 8 * 3600 }]) {
    const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 6 }, stops: townStops(70, 13), options: { costMode: "distance", countDepotKm: false, defaultServiceS: 300, searchTimeS: 2, ...options } }, config);
    const result = await runOptimization(req, { vroom: down, osrm: fakeOsrm, config });
    assert.equal(result.summary.assigned, 70);
    if (options.mode) assert.ok(result.summary.vehiclesUsed <= 3, `${result.summary.vehiclesUsed} ritten`);
    else assert.equal(result.summary.vehiclesUsed, 6);
  }
  // Kan de zoekmotor het ook niet, dan mislukt de opdracht zoals voordien.
  const windows = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 1 }, stops: townStops(5).map((s) => ({ ...s, timeWindow: { start: "09:00", end: "12:00" } })) }, config);
  await assert.rejects(runOptimization(windows, { vroom: down, osrm: fakeOsrm, config }), (e) => e.code === "upstream_unreachable");
  // Neemt VROOM de vraag aan maar blijft het antwoord uit, dan wacht de snelle start één keer, hoogstens 8 minuten.
  const waits = [];
  const silent = { solve: async ({ waitMs }) => { waits.push(waitMs / 60_000); throw new UpstreamError("vroom", "VROOM zwijgt", { code: "upstream_timeout", retryable: true }); } };
  const plain = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: townStops(20), options: { searchTimeS: 1 } }, config);
  assert.equal((await runOptimization(plain, { vroom: silent, osrm: fakeOsrm, config })).summary.assigned, 20);
  assert.deepEqual(waits, [8]);
  await assert.rejects(runOptimization(windows, { vroom: silent, osrm: fakeOsrm, config }), (e) => e.code === "upstream_timeout");
  assert.ok(waits.length === 3 && waits.slice(1).every((w) => w > 17.9 && w <= 18), waits.join(" "));
});

test("probleem van een zone: eigen kostentabel, lading en vaste kost", async () => {
  const config = baseConfig();
  const stops = townStops(6);
  const table = await fakeOsrm.table([DEPOT, ...stops]);
  const matrix = { ...table, costs: table.distances.map((r) => r.map((v) => v * 2)), startIndex: [0, 0], stopOffset: 1 };
  const make = (options) => {
    const req = normalizeOptimizeRequest({ depot: DEPOT, vehicles: { count: 2 }, stops, options }, config);
    return zoneProblem({ stops: req.stops, vehicles: req.vehicles, end: req.end, options: req.options, matrix });
  };
  const p = make({ costMode: "distance", vehicleCapacity: 4, maxDistanceKm: 100, defaultServiceS: 60 });
  assert.equal(p.cost[1], table.distances[0][1] * 2);
  assert.equal(p.time[1], table.durations[0][1]);
  assert.equal(p.closed, true);
  assert.deepEqual([...p.cap], [4, 4]);
  assert.equal(p.maxDist[0], 99_900);
  assert.equal(p.service[1], 60);
  assert.equal(p.balance[1], 300, "voor de verdeling telt een stop minstens 5 minuten");
  assert.equal(p.fixed[0], 0);
  assert.equal(p.maxWork[0], at(13), "van 08:00 tot 21:00");
  const few = make({ mode: "max_vehicles", costMode: "distance" });
  assert.equal(few.fixed[0], 10_000_000);
  assert.ok(few.lost > few.fixed[0], "een stop laten liggen is nooit goedkoper dan een wagen");
  assert.equal(few.load, null);
});
