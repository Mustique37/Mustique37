import assert from "node:assert/strict";
import test from "node:test";
import { runOptimization } from "../src/optimizer.js";
import { departureS, refineZone, searchBudgetMs, searchObstacle, solutionProblem, zoneProblem } from "../src/refine.js";
import { normalizeOptimizeRequest } from "../src/validate.js";
import { at, baseConfig, DEPOT, fakeOsrm, poorVroom, seconds, townStops } from "./helpers.js";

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
  assert.deepEqual(calls, [{ explorationLevel: 2, timeLimitS: 60 }], "VROOM geeft alleen een snel vertrekpunt");
  const work = result.routes.map((r) => r.drivingS + 300 * r.stopCount);
  const average = work.reduce((s, v) => s + v, 0) / 6;
  assert.ok(Math.max(...work) <= average * 1.25 && Math.min(...work) >= average * 0.75, work.map((w) => Math.round(w / 60)).join(" "));
  assert.ok(result.summary.searchIterations > 0 && result.summary.longestRouteS >= result.summary.shortestRouteS);
  assert.ok(progress.some((p) => /Zone 1 van 1 verbeteren: [\d.]+ km/.test(p.message)));
  assert.ok(progress.every((p, i) => i === 0 || p.percent >= progress[i - 1].percent), "de voortgang gaat nooit achteruit");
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
  const stops = townStops(10, 8);
  const req = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops, options: { explorationLevel: 5, timeLimitS: 900, searchTimeS: 1 } }, config);
  const calls = [];
  const warnings = [];
  // De tabel zegt dat alles onbereikbaar is: de zoekmotor laat dan meer stops over dan VROOM.
  const osrm = { ...fakeOsrm, table: async (pts) => ({ durations: pts.map(() => pts.map(() => 864_000)), distances: pts.map(() => pts.map(() => 10_000_000)) }) };
  const result = await runOptimization(req, { vroom: poorVroom(calls), osrm, config, log: { info() {}, warn: (m) => warnings.push(m) } });
  assert.equal(result.summary.engine, "vroom");
  assert.equal(result.summary.assigned, 10);
  assert.deepEqual(calls.map((c) => c.explorationLevel), [2, undefined]);
  assert.ok(calls[1].timeLimitS <= 840 && calls[1].timeLimitS > 800, "nooit langer dan de totale rekentijd");
  assert.equal(warnings.length, 1);

  const stop = new AbortController();
  const slow = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 2 }, stops: townStops(60), options: { searchTimeS: 60 } }, config);
  setTimeout(() => stop.abort(), 200);
  await assert.rejects(runOptimization(slow, { vroom: poorVroom(), osrm: fakeOsrm, config, signal: stop.signal }), (e) => e.code === "cancelled");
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
