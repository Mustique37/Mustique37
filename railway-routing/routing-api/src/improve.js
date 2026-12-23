import { Worker } from "node:worker_threads";
import { evaluate, fitsAlone, makeRng, SEARCH_DEFAULTS } from "./search.js";

// Verdeelt de zoektocht over rekendraden en brengt de resultaten samen.
//
// Een ploeg is één oplossing die afkoelt. Met `groups` groter dan 1 werken meerdere draden tegelijk aan dezelfde
// oplossing: elke ronde gaan de ritten in groepen naast elkaar liggende ritten uiteen, elke draad verbetert zijn groep en
// daarna komen de groepen weer samen. De indeling verandert elke ronde, zodat elke grens tussen ritten aan bod komt.

const WORKER = new URL("./search-worker.js", import.meta.url);

/** Een rekendraad met één taak tegelijk. Een draad die uitvalt of niet start, geeft null terug en doet niet meer mee. */
class Thread {
  constructor(problem, seed, params) {
    this.dead = false;
    this.error = null;
    this.pending = null;
    this.worker = null;
    const fail = () => {
      this.dead = true;
      this.pending?.(null);
      this.pending = null;
    };
    const broken = (err) => {
      this.error = typeof err?.code === "string" ? err.code : err?.name ?? "onbekend";
      fail();
    };
    try {
      this.worker = new Worker(WORKER, { workerData: { problem, seed, params } });
    } catch (err) {
      broken(err);
      return;
    }
    this.worker.on("error", broken);
    this.worker.on("exit", fail);
    this.worker.on("message", (m) => {
      const done = this.pending;
      this.pending = null;
      done?.(m);
    });
  }

  run(task) {
    if (this.dead) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.pending = resolve;
      this.worker.postMessage(task);
    });
  }

  async stop() {
    await this.worker?.terminate();
  }
}

/**
 * Zoveel werk kan elke wagen hoogstens aan: haar rit nu, gedeeld door hoe vol ze zit. Alleen voor wagens met een kortere
 * werkdag of minder laadruimte dan een andere wagen. Kan er bij gelijke wagens niets meer bij, dan ligt dat aan de rit.
 */
function mostWork(problem, routes, e) {
  const { S, N, load, cap, maxWork, maxEnd } = problem;
  const day = routes.map((_, r) => Math.min(maxWork[r], maxEnd[r]));
  const longest = Math.max(...day);
  const roomiest = load ? Math.max(...cap) : 0;
  return e.routes.map((route, r) => {
    if (day[r] === longest && (!load || cap[r] === roomiest)) return Infinity;
    if (route.stops) return route.balance / Math.max(1e-9, Math.min(1, Math.max(day[r] > 0 ? route.work / day[r] : 1, load ? route.load / cap[r] : 0)));
    for (let x = S; x < N; x++) if (fitsAlone(problem, x, r)) return day[r];
    return 0;
  });
}

/**
 * Gewenste werktijd per rit: het gemiddelde van deze oplossing, met een speling naar beneden en naar boven.
 * useAll: elke wagen moet rijden, dus het gemiddelde telt ook lege wagens mee (hoogstens zoveel als er stops zijn).
 * Een wagen met een korte werkdag of weinig laadruimte telt mee voor wat ze aankan, en de andere verdelen de rest. Anders lag
 * de band voor hen te laag en maakte het niet meer uit wie van hen het meeste werk kreeg.
 */
export function bandAround(problem, routes, { tolerance, weight, low = weight, empty, useAll }) {
  const e = evaluate(problem, routes, null);
  const most = mostWork(problem, routes, e).filter((_, r) => useAll || routes[r].length);
  let left = e.routes.reduce((s, r) => s + r.balance, 0);
  let count = Math.max(1, Math.min(most.length, problem.N - problem.S));
  for (const m of most.sort((a, b) => a - b).slice(-count)) {
    if (count === 1 || m * count >= left) break;
    left -= m;
    count--;
  }
  const average = left / count;
  // Hoe groot de speling ook is, een rit telt minstens een halve gemiddelde dag. Zonder speling (null) is er geen bovengrens.
  const lo = average * (1 - Math.min(0.5, tolerance ?? 0.5));
  const hi = tolerance === null ? Infinity : average * (1 + tolerance);
  return { lo, hi, weight, low, empty, useAll };
}

/** Hoe sterk ritten aan elkaar grenzen: het aantal buurparen tussen twee ritten. */
function routeLinks(problem, routes) {
  const { nbr, nk, N, V } = problem;
  const routeOf = new Int32Array(N).fill(-1);
  routes.forEach((list, r) => list.forEach((x) => (routeOf[x] = r)));
  const links = new Float64Array(V * V);
  const k = Math.min(12, nk);
  for (let r = 0; r < V; r++) {
    for (const x of routes[r]) {
      for (let j = 0; j < k; j++) {
        const q = routeOf[nbr[x * nk + j]];
        if (q >= 0 && q !== r) {
          links[r * V + q] += 1;
          links[q * V + r] += 1;
        }
      }
    }
  }
  return links;
}

/** Deel de wagens in groepen ritten die aan elkaar grenzen, telkens vanaf een willekeurige rit. */
export function splitVehicles(problem, routes, vehicles, groups, rng) {
  const { V } = problem;
  const links = routeLinks(problem, routes);
  const left = new Set(vehicles);
  const out = [];
  for (let g = 0; g < groups && left.size; g++) {
    const size = Math.ceil(left.size / (groups - g));
    const pool = [...left];
    const first = pool[Math.floor(rng() * pool.length)];
    const group = [first];
    left.delete(first);
    while (group.length < size) {
      let best = -1;
      let bestScore = -1;
      for (const q of left) {
        let s = 0;
        for (const r of group) s += links[r * V + q];
        // Een beetje toeval: zo komen ook andere combinaties van ritten samen.
        const score = (s + 0.5) * (0.5 + rng());
        if (score > bestScore) {
          bestScore = score;
          best = q;
        }
      }
      group.push(best);
      left.delete(best);
    }
    out.push(group);
  }
  return out;
}

/** De ritten en losse stops van een oplossing als taken, één per groep wagens. */
function tasksOf(problem, routes, absent, vehicles, groups, rng) {
  const placed = routes.reduce((s, l) => s + l.length, 0);
  // Een oplossing die nog niet staat, valt niet te verdelen: dan zoekt elke draad op alles en telt de beste.
  if (groups <= 1 || absent.length * 5 > placed) {
    return Array.from({ length: Math.max(1, groups) }, () => ({ vehicles, stops: null, routes, whole: true }));
  }
  const parts = splitVehicles(problem, routes, vehicles, groups, rng).map((part) => ({
    vehicles: part,
    stops: part.flatMap((r) => routes[r]),
    routes,
    whole: false,
  }));
  if (absent.length) {
    // Een losse stop gaat naar de groep met de meeste dichte buren.
    const groupOf = new Int32Array(problem.N).fill(-1);
    parts.forEach((p, g) => p.stops.forEach((x) => (groupOf[x] = g)));
    for (const x of absent) {
      const votes = new Float64Array(parts.length);
      for (let j = 0; j < problem.nk && j < 30; j++) {
        const g = groupOf[problem.nbr[x * problem.nk + j]];
        if (g >= 0) votes[g] += (1 + rng()) / (j + 1);
      }
      parts[votes.indexOf(Math.max(...votes))].stops.push(x);
    }
  }
  return parts;
}

const absentOf = (problem, routes) => {
  const seen = new Uint8Array(problem.N);
  for (const list of routes) for (const x of list) seen[x] = 1;
  const out = [];
  for (let x = problem.S; x < problem.N; x++) if (!seen[x]) out.push(x);
  return out;
};

const DAY_S = 86_400;

/**
 * Gemiddelde kost per stop: de maat voor de temperatuur, zodat ze past bij km of seconden, stad of platteland. Uit het
 * vertrekpunt als dat minstens het deel `share` van de stops inplant, anders uit de weg naar de dichtste buren. Trajecten
 * langer dan een dag tellen niet mee: zo staat een onbereikbaar adres in de tabel, en één zo'n adres zou de zoektocht voor
 * alle andere stops te wild maken.
 */
export function costPerStop(problem, warm, share = 0.5) {
  const { N, S, cost, time, nbr, nk } = problem;
  const placed = warm ? warm.reduce((s, list) => s + list.length, 0) : 0;
  if (placed && placed >= share * (N - S)) {
    const c = evaluate(problem, warm, null).cost / placed;
    if (c > 0) return c;
  }
  let sum = 0;
  let pairs = 0;
  for (let x = S; x < N; x++) {
    for (let j = 0; j < Math.min(4, nk); j++) {
      const at = x * N + nbr[x * nk + j];
      if (time[at] >= DAY_S) continue;
      sum += cost[at];
      pairs++;
    }
  }
  return Math.max(1, (2 * sum) / Math.max(1, pairs));
}

/**
 * Zet de stops van elke rit apart in de kortste volgorde, zonder te kijken naar de verdeling van het werk: wie welke stops
 * krijgt, blijft gelijk. Zo rijdt een lichte rit nooit om, alleen om aan genoeg werktijd te komen.
 */
export async function shortestOrders(problem, routes, { threads = 4, seed = 1, signal } = {}) {
  const out = [...routes];
  const queue = routes.map((_, r) => r).filter((r) => routes[r].length > 1).sort((a, b) => routes[b].length - routes[a].length);
  if (!queue.length || signal?.aborted) return out;
  const scale = costPerStop(problem, routes);
  const pool = Array.from({ length: Math.min(threads, queue.length) }, (_, i) => new Thread(problem, seed * 2003 + i, {}));
  const stopAll = () => Promise.all(pool.map((t) => t.stop().catch(() => {})));
  const onAbort = () => void stopAll();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await Promise.all(
      pool.map(async (thread) => {
        for (let r = queue.shift(); r !== undefined; r = queue.shift()) {
          const alone = routes.map((list, i) => (i === r ? list : []));
          const res = await thread.run({
            id: r, vehicles: [r], stops: routes[r], routes: alone, band: null,
            tA: scale * 0.3, tB: scale * 0.003, ms: null, iterations: 400 + 100 * routes[r].length,
          });
          if (!res) return;
          const list = res.best[r];
          if (list.length === routes[r].length && evaluate(problem, res.best, null).cost < evaluate(problem, alone, null).cost) out[r] = list;
        }
      }),
    );
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await stopAll();
  }
  return out;
}

/**
 * Verbeter een oplossing met meerdere rekendraden.
 * @param {object} problem uit buildProblem
 * @param {object} o
 * @param {number[][]} [o.warm]     ritten per wagen om van te vertrekken
 * @param {number[]} [o.vehicles]   alleen deze wagens gebruiken
 * @param {number} [o.ms]           rekentijd; of o.iterations stappen per draad
 * @param {number} [o.threads]      aantal rekendraden
 * @param {number} [o.groups]       draden per ploeg
 * @param {object} [o.balance]      { tolerance, weight, low, empty, useAll }: band rond de gemiddelde werktijd
 * @param {object} [o.absent]       { base, grow }: gewicht van een stop zonder rit, in keren de gemiddelde kost per stop;
 *                                  grow is hoeveel het groeit per keer dat alle stops gemiddeld aan de beurt kwamen
 * @param {Function} [o.stopWhen]   stop zodra de beste oplossing hieraan voldoet
 * @param {object} [o.log]          logger, voor rekendraden die uitvallen
 * @returns {Promise<null|{routes:number[][], evaluation:object, band:object, iterations:number, epochs:number, trace:number[]}>}
 */
export async function improve(problem, o = {}) {
  const { warm = null, ms = 60_000, iterations = null, threads = 4, seed = 1, balance = null, absent = null, stopWhen = null, signal, onProgress, log } = o;
  if (signal?.aborted) return null;
  const vehicles = o.vehicles ?? Array.from({ length: problem.V }, (_, r) => r);
  const groups = Math.max(1, Math.min(o.groups ?? threads, threads, Math.floor(vehicles.length / 2) || 1));
  const teams = Math.max(1, Math.floor(threads / groups));
  const epochs = o.epochs ?? Math.max(8, Math.min(240, Math.round((ms ?? 60_000) / 400)));
  const polish = o.polish ?? 0.04;
  const rng = makeRng(seed * 7919 + 13);
  const empty = () => Array.from({ length: problem.V }, () => []);

  let band = balance ? (warm ? bandAround(problem, warm, balance) : null) : problem.band;
  const state = Array.from({ length: teams }, (_, t) => ({
    // De eerste ploeg vertrekt van de gegeven oplossing, de tweede van nul: zo blijft er variatie.
    current: warm && t % 2 === 0 ? warm : empty(),
    total: Infinity,
    candidate: null,
  }));
  let champion = { routes: null, total: Infinity };
  if (warm) {
    const e = evaluate(problem, warm, band);
    if (e.ok) champion = { routes: warm, total: e.total };
  }
  // De gewichten van stops zonder rit zijn afgesteld op de weg naar de buren, tenzij alles al een plaats heeft.
  const scale = costPerStop(problem, warm, absent ? 1 : 0.5);
  const params = { ...o.params };
  if (absent) {
    params.base = absent.base * scale;
    params.grow = ((absent.grow ?? 0) * scale * (params.meanRemoved ?? SEARCH_DEFAULTS.meanRemoved)) / Math.max(1, problem.N - problem.S);
  }
  const t0 = Math.max(1e-3, (o.hot ?? 1) * scale);
  const t1 = Math.max(1e-4, (o.cold ?? 0.036) * scale);
  const trace = [];
  let done = 0;
  let round = 0;
  let broken = false;
  const started = performance.now();

  const pool = Array.from({ length: teams * groups }, (_, i) => new Thread(problem, seed * 1009 + i * 17 + 1, params));
  const stopAll = () => Promise.all(pool.map((t) => t.stop().catch(() => {})));
  const onAbort = () => void stopAll();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const main = Math.max(1, Math.round(epochs * (1 - polish)));
    for (; round < epochs; round++) {
      const e = round;
      const cooling = e < main;
      const tA = cooling ? t0 * (t1 / t0) ** (e / main) : t1 * 0.1;
      const tB = cooling ? t0 * (t1 / t0) ** ((e + 1) / main) : t1 * 0.01;
      // De laatste rondes verbeteren alleen nog de beste oplossing.
      if (e === main && champion.routes) for (const s of state) s.current = champion.routes;
      const slice = iterations !== null ? null : Math.max(20, (ms - (performance.now() - started)) / (epochs - e));
      const steps = iterations === null ? null : Math.max(1, Math.ceil(iterations / epochs));
      const jobs = state.flatMap((s, t) =>
        tasksOf(problem, s.current, groups > 1 ? absentOf(problem, s.current) : [], vehicles, groups, rng).map((part, g) => ({ t, part, thread: pool[t * groups + g] })),
      );
      const results = await Promise.all(
        jobs.map((j, id) => j.thread.run({ id, vehicles: j.part.vehicles, stops: j.part.stops, routes: j.part.routes, band, tA, tB, ms: slice, iterations: steps })),
      );
      if (signal?.aborted) break;
      if (pool.every((t) => t.dead)) {
        // Zonder rekendraden is er niet gezocht: geef het vertrekpunt dan niet door als resultaat.
        broken = e < epochs / 2;
        break;
      }
      state.forEach((s, t) => {
        const mine = jobs.map((j, i) => ({ t: j.t, part: j.part, res: results[i] })).filter((x) => x.t === t && x.res);
        for (const x of mine) done += x.res.iterations;
        s.candidate = s.current;
        if (!mine.length) return;
        if (mine[0].part.whole) {
          const top = mine.map((x) => ({ x, total: evaluate(problem, x.res.best, band).total })).sort((a, b) => a.total - b.total)[0].x;
          s.current = top.res.current;
          s.candidate = top.res.best;
          return;
        }
        const current = [...s.current];
        const best = [...s.current];
        for (const { part, res } of mine) {
          for (const r of part.vehicles) {
            current[r] = res.current[r];
            best[r] = res.best[r];
          }
        }
        s.current = current;
        s.candidate = best;
      });
      // De band schuift mee met de gemiddelde werktijd, tot de helft van de zoektocht.
      if (balance && (e < epochs / 2 || !band)) {
        const lead = state.map((s) => ({ s, total: evaluate(problem, s.candidate, band).total })).sort((a, b) => a.total - b.total)[0].s;
        band = bandAround(problem, lead.candidate, balance);
        if (champion.routes) champion.total = evaluate(problem, champion.routes, band).total;
      }
      for (const s of state) {
        s.total = evaluate(problem, s.current, band).total;
        const c = evaluate(problem, s.candidate, band);
        if (c.ok && c.total < champion.total - 1e-6) champion = { routes: s.candidate, total: c.total };
      }
      // Ploegen die achterblijven, nemen de stand van de beste ploeg over.
      if (teams > 1 && cooling && e % Math.max(1, Math.round(epochs / 20)) === 0 && e > epochs * 0.15) {
        const order = [...state].sort((a, b) => a.total - b.total);
        for (let i = 0; i < Math.floor(teams / 2); i++) order[teams - 1 - i].current = order[i].current;
      }
      trace.push(Math.round(champion.total));
      if (champion.routes) onProgress?.({ done: e + 1, total: epochs, routes: champion.routes, best: champion.total });
      if (stopWhen && champion.routes && stopWhen(evaluate(problem, champion.routes, band))) break;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await stopAll();
  }
  const lost = pool.filter((t) => t.error);
  if (lost.length && !signal?.aborted) log?.warn("rekendraden uitgevallen", { aantal: lost.length, van: pool.length, reason: lost[0].error });
  if (signal?.aborted || broken || !champion.routes) return null;
  return { routes: champion.routes, evaluation: evaluate(problem, champion.routes, band), band, iterations: done, epochs: round, trace, threads: teams * groups, groups };
}
