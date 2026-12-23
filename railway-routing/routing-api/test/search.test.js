import assert from "node:assert/strict";
import test from "node:test";
import { bandAround, costPerStop, improve, splitVehicles } from "../src/improve.js";
import { bandPenalty, buildProblem, evaluate, makeRng, neighbours, Search } from "../src/search.js";
import { DEPOT, fakeOsrm, meters, townStops } from "./helpers.js";

test("zoekmotor: bijgehouden totalen kloppen met een volledige herberekening, ook na terugdraaien", () => {
  let accepted = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = makeRng(seed);
    const n = 1 + Math.floor(g() * 50);
    const V = 1 + Math.floor(g() * 6);
    const S = 1 + Math.floor(g() * 2);
    const N = n + S;
    const pt = Array.from({ length: N }, () => [g() * 1e4, g() * 1e4]);
    const cost = pt.map((a) => pt.map((b) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * (0.9 + 0.3 * g()))));
    const time = cost.map((r) => r.map((v) => Math.round((v / 10) * (0.8 + 0.4 * g()))));
    const service = Array.from({ length: N }, (_, i) => (i < S ? 0 : Math.round(g() * 300)));
    const p = buildProblem({
      S, V, cost, time, service, start: Array.from({ length: V }, () => Math.floor(g() * S)), closed: g() < 0.5,
      dist: cost, maxDist: g() < 0.7 ? 60_000 : null, balance: g() < 0.5 ? service.map((v, i) => (i < S ? 0 : Math.max(v, 200))) : null,
      load: g() < 0.5 ? Array.from({ length: N }, () => 1 + Math.floor(g() * 3)) : null, cap: 30,
      maxStops: g() < 0.5 ? Math.ceil((n / V) * 1.3) : null, maxWork: g() < 0.5 ? 12_000 : null, maxDrive: g() < 0.5 ? 9000 : null,
      fixed: g() < 0.3 ? 5000 : null, maxEnd: g() < 0.5 ? 11_000 : null, lead: g() < 0.5 ? Array.from({ length: N }, () => Math.round((g() - 0.5) * 3000)) : null,
      band: g() < 0.6 ? { lo: 3000, hi: 6000, weight: 10, low: g() < 0.5 ? 2 : undefined, useAll: g() < 0.5 } : null,
    });
    const s = new Search(p, seed, { near: g() < 0.5 ? 5 : 0, whole: g() < 0.3 ? 0.1 : 0, retry: g() < 0.7 ? 3 : 0, base: g() < 0.5 ? 2000 : 0, grow: g() < 0.5 ? 1 : 0 });
    s.recreate();
    s.load(s.snapshot());
    const check = () => {
      const e = evaluate(p, s.snapshot());
      assert.ok(Math.abs(e.total - s.score()) < 1e-3, `totaal ${seed}`);
      const waiting = [...s.absent.subarray(0, s.nAbsent)];
      assert.ok(Math.abs(waiting.reduce((a, x) => a + s.weight[x], 0) - s.absW) < 1e-3, `gewicht ${seed}`);
      assert.equal(e.missing, s.nAbsent);
      assert.equal(e.double, 0);
      assert.ok(e.ok, `grens ${seed}`);
    };
    check();
    for (let i = 0; i < 200; i++) {
      const before = JSON.stringify(s.snapshot());
      const score = s.score();
      if (s.step(300)) accepted++;
      else {
        assert.equal(JSON.stringify(s.snapshot()), before);
        assert.ok(Math.abs(s.score() - score) < 1e-3);
      }
      if (i % 10 === 0) check();
    }
    check();
    // Een deel van de wagens: alleen hun stops doen mee en er raakt niets kwijt.
    const full = s.snapshot();
    const some = full.map((_, r) => r).filter((r) => r % 2 === 0);
    const mine = some.flatMap((r) => full[r]);
    s.load(full, { vehicles: some, stops: mine });
    for (let i = 0; i < 50; i++) s.step(300);
    const part = s.snapshot();
    assert.deepEqual([...part.flat(), ...s.absent.subarray(0, s.nAbsent)].sort((a, b) => a - b), mine.sort((a, b) => a - b));
    assert.ok(part.every((l, r) => !l.length || some.includes(r)));
  }
  assert.ok(accepted > 1000);
});

test("zoekmotor: vindt de beste volgorde van een kleine open rit", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const g = makeRng(seed * 31);
    const pts = Array.from({ length: 8 }, () => ({ lat: 50.8 + g() * 0.3, lng: 3.5 + g() * 0.4 }));
    const cost = pts.map((a) => pts.map((b) => Math.round(meters(a, b))));
    // Alle volgordes van 7 stops nagaan.
    let best = Infinity;
    const walk = (last, left, sum) => {
      if (sum >= best) return;
      if (!left.length) best = sum;
      left.forEach((x, i) => walk(x, [...left.slice(0, i), ...left.slice(i + 1)], sum + cost[last][x]));
    };
    walk(0, [1, 2, 3, 4, 5, 6, 7], 0);
    const s = new Search(buildProblem({ V: 1, cost, time: cost, service: Array(8).fill(0) }), seed);
    s.recreate();
    s.commit();
    s.record();
    s.run({ tA: 3000, tB: 30, iterations: 3000 });
    assert.equal(s.bestTotal, best, `zaad ${seed}`);
  }
});

test("zoekmotor: buren staan van dichtbij naar ver en de boete telt buiten de band", () => {
  const cost = Int32Array.from([0, 5, 9, 2, 5, 0, 1, 7, 9, 1, 0, 4, 2, 7, 4, 0]);
  const { list, k } = neighbours(4, 1, cost, 10);
  assert.equal(k, 2);
  assert.deepEqual([...list.slice(k, 2 * k)], [2, 3]);
  const band = { lo: 100, hi: 200, weight: 2, useAll: true };
  assert.equal(bandPenalty(band, 150, 3), 0);
  assert.equal(bandPenalty(band, 250, 3), 100);
  assert.equal(bandPenalty(band, 60, 3), 80);
  assert.equal(bandPenalty({ ...band, low: 0.5 }, 60, 3), 20, "te weinig werk mag lichter wegen");
  assert.equal(bandPenalty(band, 0, 0), 200, "een wagen die niet rijdt telt als een lege dag");
  assert.equal(bandPenalty({ ...band, useAll: false }, 0, 0), 0);
  assert.equal(bandPenalty(null, 999, 3), 0);
});

test("rekendraden: beter dan het vertrekpunt, eerlijk verdeeld, en een deel van de wagens blijft leeg op vraag", async () => {
  const stops = townStops(120);
  const { durations, distances } = await fakeOsrm.table([DEPOT, ...stops]);
  const problem = buildProblem({ V: 6, cost: distances, time: durations, service: [0, ...stops.map(() => 300)] });
  const warm = Array.from({ length: 6 }, (_, r) => stops.map((_, i) => i + 1).filter((x) => x % 6 === r));
  const before = evaluate(problem, warm, null);
  const balance = { tolerance: 0.15, weight: 40, useAll: true };
  for (const groups of [1, 2]) {
    const res = await improve(problem, { warm, threads: 2, groups, iterations: 12_000, epochs: 12, balance });
    assert.equal(res.evaluation.missing, 0);
    assert.ok(res.evaluation.ok);
    assert.ok(res.evaluation.cost < before.cost * 0.6, `${res.evaluation.cost} tegen ${before.cost}`);
    const work = res.evaluation.routes.map((r) => r.balance);
    const average = work.reduce((s, v) => s + v, 0) / 6;
    assert.ok(Math.max(...work) < average * 1.2 && Math.min(...work) > average * 0.8, "de werktijd ligt rond het gemiddelde");
  }
  const three = await improve(problem, { warm: null, threads: 2, groups: 1, iterations: 8000, epochs: 8, vehicles: [0, 2, 5] });
  assert.deepEqual([1, 3, 4].map((r) => three.routes[r].length), [0, 0, 0], "andere wagens blijven leeg");
  assert.equal(three.evaluation.missing, 0);

  const stop = new AbortController();
  const running = improve(problem, { warm, threads: 2, ms: 60_000, signal: stop.signal });
  setTimeout(() => stop.abort(), 100);
  const t0 = Date.now();
  assert.equal(await running, null);
  assert.ok(Date.now() - t0 < 5000, "annuleren stopt de draden meteen");

  // Vallen alle draden uit of starten ze niet, dan komt er geen resultaat, ook al was er een bruikbaar vertrekpunt.
  const lines = [];
  const log = { warn: (message, { aantal, reason }) => lines.push([message, aantal, reason]) };
  for (const fault of [{ nbr: null }, { cannotBeCopied: () => {} }]) {
    assert.equal(await improve({ ...problem, ...fault }, { warm, threads: 2, groups: 1, iterations: 1000, epochs: 8, balance, log }), null);
  }
  assert.deepEqual(lines, [["rekendraden uitgevallen", 2, "TypeError"], ["rekendraden uitgevallen", 2, "DataCloneError"]]);
});

test("een slecht vertrekpunt laat niemand omrijden om aan genoeg werktijd te komen", async () => {
  const stops = townStops(60, 3);
  const { durations, distances } = await fakeOsrm.table([DEPOT, ...stops]);
  const problem = buildProblem({ V: 4, cost: distances, time: durations, service: [0, ...stops.map(() => 120)] });
  const all = stops.map((_, i) => i + 1);
  const spread = Array.from({ length: 4 }, (_, r) => all.filter((x) => x % 4 === r));
  const cost = [];
  // Van nul, met alle stops kriskras verdeeld, en met alles in één rit.
  for (const warm of [null, spread, [all, [], [], []]]) {
    const res = await improve(problem, { warm, threads: 2, groups: 1, iterations: 12_000, epochs: 12, balance: { tolerance: 0.05, weight: 40, low: 12, empty: 1_000_000, useAll: true } });
    assert.ok(res.routes.every((l) => l.length), "iedereen rijdt");
    cost.push(res.evaluation.cost);
  }
  assert.ok(Math.max(...cost) < Math.min(...cost) * 1.05, cost.join(" "));
});

test("een onbereikbaar adres of een krappe dag maakt de ritten van de andere stops niet slechter", async () => {
  const stops = townStops(80, 9);
  const { durations, distances } = await fakeOsrm.table([DEPOT, ...stops]);
  const cut = (m, far) => m.map((row, a) => row.map((v, b) => (a !== b && (a === 80 || b === 80) ? far : v)));
  const make = (d, t) => buildProblem({ V: 5, cost: d, time: t, service: [0, ...stops.map(() => 300)], maxWork: 40_000 });
  const without = (m) => m.slice(0, 80).map((row) => row.slice(0, 80));
  const plain = buildProblem({ V: 5, cost: without(distances), time: without(durations), service: [0, ...stops.slice(1).map(() => 300)], maxWork: 40_000 });
  const lost = make(cut(distances, 10_000_000), cut(durations, 864_000));
  assert.ok(Math.abs(costPerStop(lost, null) / costPerStop(plain, null) - 1) < 0.1, "de maat zonder vertrekpunt");
  const warm = Array.from({ length: 5 }, (_, r) => stops.map((_, i) => i + 1).filter((x) => x < 80 && x % 5 === r));
  assert.equal(costPerStop(lost, warm), costPerStop(plain, warm), "de maat met een vertrekpunt");
  const run = (problem) => improve(problem, { warm, threads: 2, groups: 1, iterations: 10_000, epochs: 10 });
  const [a, b] = [await run(plain), await run(lost)];
  assert.equal(b.evaluation.missing, 1);
  assert.ok(b.evaluation.cost < a.evaluation.cost * 1.03, `${b.evaluation.cost} tegen ${a.evaluation.cost}`);
});

test("band: een wagen met een korte dag of weinig laadruimte telt mee voor wat ze aankan, de andere verdelen de rest", () => {
  // 40 stops van 100 s zonder rijtijd, samen 4000 s werk voor vier wagens.
  const zero = Array.from({ length: 41 }, () => new Array(41).fill(0));
  const service = [0, ...new Array(40).fill(100)];
  const routes = (...sizes) => {
    let next = 1;
    return sizes.map((k) => Array.from({ length: k }, () => next++));
  };
  const average = (list, limits, useAll = true) =>
    Math.round(bandAround(buildProblem({ V: 4, cost: zero, time: zero, service, ...limits }), list, { tolerance: 0, weight: 40, useAll }).lo);
  const load = [0, ...new Array(40).fill(1)];
  const [day, room] = [(d) => ({ maxWork: [9000, 9000, 9000, d] }), (c) => ({ load, cap: [99, 99, 99, c] })];
  assert.equal(average(routes(20, 10, 5, 5), {}), 1000);
  assert.equal(average(routes(20, 10, 5, 5), { maxWork: 2000 }), 1000, "gelijke wagens, ook als er één vol zit");
  for (const limits of [day(500), room(5)]) {
    assert.equal(average(routes(20, 10, 5, 5), limits), 1167, "vol met 500 s: de drie andere verdelen 3500 s");
    assert.equal(average(routes(20, 10, 8, 2), limits), 1167, "ook als ze nog niet vol zit");
  }
  assert.equal(average(routes(20, 10, 8, 2), day(2000)), 1000, "korter, maar lang genoeg voor een gemiddelde dag");
  assert.equal(average(routes(20, 10, 10, 0), day(500)), 1167, "leeg, maar er past wel iets in");
  assert.equal(average(routes(20, 10, 10, 0), day(50)), 1333, "er past geen enkele stop in");
  assert.equal(average(routes(20, 20, 0, 0), day(500), false), 2000, "zonder useAll tellen lege wagens niet mee");
  // Een stop op het vertrekpunt zonder levertijd past zelfs in een werkdag van nul uur.
  const none = { service: [0, 0, ...new Array(39).fill(100)], ...day(0) };
  assert.equal(average([Array.from({ length: 13 }, (_, i) => i + 2), Array.from({ length: 13 }, (_, i) => i + 15), Array.from({ length: 13 }, (_, i) => i + 28), [1]], none), 1300);
});

test("volle en kleine wagens samen: de volle wagens krijgen evenveel werk", async () => {
  // Vier wagens zonder grens en vier kleine: 5 stops laadruimte, of een dag van drie uur.
  for (const [n, seed, limits] of [
    [120, 21, { load: true, cap: [100, 100, 100, 100, 5, 5, 5, 5] }],
    [120, 22, { load: true, cap: [100, 100, 100, 100, 5, 5, 5, 5] }],
    [150, 21, { maxWork: [50_000, 50_000, 50_000, 50_000, 10_800, 10_800, 10_800, 10_800] }],
  ]) {
    const stops = townStops(n, seed);
    const { durations, distances } = await fakeOsrm.table([DEPOT, ...stops]);
    const problem = buildProblem({
      V: 8, cost: distances, time: durations, service: [0, ...stops.map(() => 300)], ...limits, ...(limits.load && { load: [0, ...stops.map(() => 1)] }),
    });
    const balance = { tolerance: 0.1, weight: 40, low: 12, empty: 1_000_000, useAll: true };
    const { evaluation } = await improve(problem, { threads: 2, groups: 1, iterations: 16_000, epochs: 16, seed: seed - 20, balance });
    assert.equal(evaluation.missing, 0);
    const work = evaluation.routes.slice(0, 4).map((r) => r.balance);
    assert.ok(Math.max(...work) < Math.min(...work) * 1.35, work.map((w) => (w / 3600).toFixed(1)).join(" "));
  }
});

test("band en groepen: gemiddelde werktijd met speling, elke wagen in precies één groep", async () => {
  const stops = townStops(40);
  const { durations, distances } = await fakeOsrm.table([DEPOT, ...stops]);
  const problem = buildProblem({ V: 5, cost: distances, time: durations, service: [0, ...stops.map(() => 300)] });
  const routes = Array.from({ length: 5 }, (_, r) => stops.map((_, i) => i + 1).filter((x) => x % 5 === r));
  const average = evaluate(problem, routes, null).routes.reduce((s, r) => s + r.balance, 0) / 5;
  const band = bandAround(problem, routes, { tolerance: 0.2, weight: 40, useAll: true });
  assert.ok(Math.abs(band.lo - 0.8 * average) < 1e-6 && Math.abs(band.hi - 1.2 * average) < 1e-6);
  assert.equal(bandAround(problem, routes, { tolerance: null, weight: 40, useAll: true }).hi, Infinity);
  const parts = splitVehicles(problem, routes, [0, 1, 2, 3, 4], 2, makeRng(1));
  assert.deepEqual(parts.map((p) => p.length), [3, 2]);
  assert.deepEqual(parts.flat().sort(), [0, 1, 2, 3, 4]);
});
