import { improve, shortestOrders } from "./improve.js";
import { buildProblem, evaluate, Search } from "./search.js";

// Verbetert de oplossing van VROOM voor één zone met de eigen zoekmotor.
// De balans telt hier op werktijd (rijden en leveren), niet op het aantal stops: een rit met weinig stops ver weg kan
// even lang duren als een rit met veel stops dichtbij.

// De tabel en de route van OSRM ronden elk traject anders af. Blijf daarom een fractie onder een grens in km of rijtijd.
export const MARGIN_S = 60;
export const MARGIN_M = 100;

// Zoektijd volgens het zoekniveau van de opdracht: milliseconden per stop, met een maximum voor de hele opdracht.
const BUDGETS = [
  { level: 5, perStop: 300, max: 300_000 },
  { level: 3, perStop: 110, max: 120_000 },
  { level: 0, perStop: 40, max: 45_000 },
];

/** Zoektijd in ms voor een zone met n van de `total` stops. */
export function searchBudgetMs(options, n, total = n, vehicles = 2) {
  const { perStop, max } = BUDGETS.find((b) => options.explorationLevel >= b.level);
  const whole = options.searchTimeS != null ? options.searchTimeS * 1000 : Math.min(max, total * perStop);
  // Eén rit is alleen een volgorde: daar is weinig tijd voor nodig.
  const cap = vehicles === 1 ? n * 60 : Infinity;
  return Math.max(300, Math.round(Math.min(cap, (whole * n) / Math.max(1, total))));
}

/** Waarom de zoekmotor deze zone niet kan verbeteren, of null als het wel kan. */
export function searchObstacle({ stops, vehicles, options, config }) {
  if (!config.searchEnabled || options.searchTimeS === 0) return "uitgeschakeld";
  if (stops.length < 3) return "te weinig stops";
  if (stops.length > config.searchMaxStops) return "te veel stops";
  if (stops.some((s) => s.timeWindow)) return "eigen tijdvenster per stop";
  const timed = options.earlyStart?.length || options.firstDeliveryS !== null;
  const same = (pick) => vehicles.every((v) => pick(v) === pick(vehicles[0]));
  if (timed && !(same((v) => v.shiftStart) && same((v) => `${v.start.lat},${v.start.lng}`))) return "verschillende vertrekuren of vertrekpunten";
  return null;
}

/**
 * Vertrekuur van een rit die met een stop op d seconden rijden begint: het gewone uur of dat van de startregel, en nooit
 * zo vroeg dat er voor het eerste leveruur geleverd wordt. Op hele minuten, zoals de planning ze toont.
 */
export function departureS(d, options, shiftStart) {
  const rule = options.earlyStart?.find((r) => d >= r.minDriveS + MARGIN_S);
  const start = rule ? rule.startS : shiftStart;
  return Math.max(start, Math.ceil(((options.firstDeliveryS ?? 0) - d) / 60) * 60);
}

/** Het probleem van één zone in de vorm van de zoekmotor. Knopen: eerst de vertrekpunten, dan de stops. */
export function zoneProblem({ stops, vehicles, end, options, matrix }) {
  const S = matrix.stopOffset;
  const N = S + stops.length;
  const closed = end === "depot";
  const distanceCost = options.costMode === "distance";
  const perNode = (f) => Array.from({ length: N }, (_, i) => (i < S ? 0 : f(stops[i - S], i)));
  const shiftStart = vehicles[0].shiftStart;
  const timed = options.earlyStart?.length || options.firstDeliveryS !== null;
  const lead = timed ? perNode((_, i) => departureS(matrix.durations[matrix.startIndex[0]][i], options, shiftStart) - shiftStart) : null;
  const km = options.maxFirstToLastKm ?? options.maxDistanceKm;
  const few = options.mode === "max_vehicles";
  return buildProblem({
    S,
    V: vehicles.length,
    start: matrix.startIndex,
    closed,
    cost: matrix.costs ?? matrix.durations,
    time: matrix.durations,
    dist: matrix.distances,
    service: perNode((s) => s.serviceS),
    // Zonder of met een te korte stoptijd zou een rit met veel stops even zwaar lijken als een rit met weinig stops.
    balance: perNode((s) => Math.max(s.serviceS, options.balanceServiceS)),
    load: vehicles.some((v) => v.capacity) ? perNode((s) => s.parcels) : null,
    cap: vehicles.map((v) => v.capacity),
    maxStops: options.maxStopsPerRoute,
    maxDist: km ? km * 1000 - MARGIN_M : null,
    maxDrive: options.maxDrivingTimeS ? options.maxDrivingTimeS - MARGIN_S : null,
    maxWork: options.maxRouteDurationS ? options.maxRouteDurationS - (closed ? MARGIN_S : 0) : null,
    maxEnd: vehicles.map((v) => v.shiftEnd - v.shiftStart),
    lead: lead?.some((v) => v !== 0) ? lead : null,
    fixed: few ? (distanceCost ? 10_000_000 : 36_000) : null,
  });
}

/** Ritten per wagen omzetten naar de vorm van de VROOM-client, met vertrek, aankomst per stop en einde. */
export function scheduleRoutes(routes, { stops, vehicles, end, options, matrix }) {
  const S = matrix.stopOffset;
  const timed = options.earlyStart?.length || options.firstDeliveryS !== null;
  const out = [];
  routes.forEach((list, vehicleIdx) => {
    if (!list.length) return;
    const v = vehicles[vehicleIdx];
    const from = matrix.startIndex[vehicleIdx];
    const startS = timed ? departureS(matrix.durations[from][list[0]], options, v.shiftStart) : v.shiftStart;
    let t = startS;
    let prev = from;
    const arrivals = list.map((x) => {
      t += matrix.durations[prev][x];
      const arrival = t;
      t += stops[x - S].serviceS;
      prev = x;
      return arrival;
    });
    if (end === "depot") t += matrix.durations[prev][from];
    out.push({ vehicleIdx, stopIdx: list.map((x) => x - S), arrivals, startS, endS: t });
  });
  return out;
}

/** Kijk een oplossing na op de tabellen zelf, los van de zoekmotor. Geeft de eerste fout terug, of null. */
export function solutionProblem(routes, unassignedIdx, { stops, vehicles, end, options, matrix }) {
  const S = matrix.stopOffset;
  const seen = new Uint8Array(stops.length);
  const usedVehicles = new Set();
  for (const i of [...routes.flatMap((r) => r.stopIdx), ...unassignedIdx]) {
    if (!(i >= 0 && i < stops.length) || seen[i]) return "een stop komt dubbel voor of bestaat niet";
    seen[i] = 1;
  }
  if (seen.includes(0)) return "een stop ontbreekt";
  const km = options.maxFirstToLastKm ?? options.maxDistanceKm;
  for (const r of routes) {
    const v = vehicles[r.vehicleIdx];
    if (!v || usedVehicles.has(r.vehicleIdx)) return "een wagen rijdt twee ritten";
    usedVehicles.add(r.vehicleIdx);
    const from = matrix.startIndex[r.vehicleIdx];
    const nodes = [from, ...r.stopIdx.map((i) => i + S), ...(end === "depot" ? [from] : [])];
    let drive = 0;
    let dist = 0;
    let t = r.startS;
    for (let k = 1; k < nodes.length; k++) {
      drive += matrix.durations[nodes[k - 1]][nodes[k]];
      dist += matrix.distances[nodes[k - 1]][nodes[k]];
      t += matrix.durations[nodes[k - 1]][nodes[k]];
      if (k <= r.stopIdx.length) {
        if (r.arrivals[k - 1] !== t) return "een aankomsttijd klopt niet";
        t += stops[r.stopIdx[k - 1]].serviceS;
      }
    }
    if (t !== r.endS) return "een einduur klopt niet";
    if (r.startS < v.shiftStart) {
      const toFirst = matrix.durations[nodes[0]][nodes[1]];
      if (!options.earlyStart?.some((e) => e.startS <= r.startS && toFirst >= e.minDriveS)) return "een rit vertrekt te vroeg";
    }
    if (options.firstDeliveryS !== null && r.arrivals[0] < options.firstDeliveryS) return "een rit levert te vroeg";
    if (r.endS > v.shiftEnd) return "een rit eindigt na het werkvenster";
    if (options.maxRouteDurationS && r.endS - r.startS > options.maxRouteDurationS) return "een rit duurt te lang";
    if (options.maxDrivingTimeS && drive > options.maxDrivingTimeS) return "een rit heeft te veel rijtijd";
    if (km && dist > km * 1000) return "een rit heeft te veel km";
    if (options.maxStopsPerRoute && r.stopIdx.length > options.maxStopsPerRoute) return "een rit heeft te veel stops";
    if (v.capacity && r.stopIdx.reduce((s, i) => s + stops[i].parcels, 0) > v.capacity) return "een rit heeft te veel pakjes";
  }
  return null;
}

// Boete per seconde werktijd boven de gewenste band (weight) en eronder (low). Een seconde rijden kost 14 tot 25 m op gewone
// wegen, of 1 bij kost op tijd: te veel werk weegt zwaarder dan dat, te weinig werk lichter. Een wagen die niet rijdt (empty)
// kost meer dan eender welke rit: 1.000 km of 10 uur.
const BALANCE_KM = { weight: 40, low: 12, empty: 1_000_000 };
const BALANCE_TIME = { weight: 3, low: 0.7, empty: 36_000 };

// Gewicht van een stop zonder rit, in keren de gemiddelde kost per stop. Groeit het, dan dringt een moeilijke stop zich na
// een tijd binnen ten koste van makkelijke, die daarna elders een plaats vinden: zo raakt een krappe dag toch rond.
const EVERY_STOP = { base: 6.5, grow: 0.5 };
const MOST_STOPS = { base: 3.3 };

/** Haal uit een vertrekpunt wat boven een grens zit: VROOM kent niet elke grens en rekent zonder onze marges. */
function fitted(problem, routes) {
  const s = new Search(problem);
  s.load(routes);
  return { routes: s.snapshot(), missing: s.nAbsent };
}

/** De minste meters van één punt naar elk ander punt, ook langs andere stops. */
function fewestMeters(table, N, from) {
  const best = new Float64Array(N).fill(Infinity);
  const left = Array.from({ length: N }, (_, i) => i);
  best[from] = 0;
  while (left.length) {
    let k = 0;
    for (let i = 1; i < left.length; i++) if (best[left[i]] < best[left[k]]) k = i;
    const a = left[k];
    left[k] = left.at(-1);
    left.pop();
    for (const b of left) best[b] = Math.min(best[b], best[a] + table[a * N + b]);
  }
  return best;
}

/**
 * Aantal stops dat zelfs als enige stop in geen enkele wagen past. De tabel geeft de km van de snelste weg: langs een andere
 * stop kan het met minder km, dus voor de km-grens telt de kortste weg.
 */
export function hopeless({ S, N, V, start, closed, time, dist, distT, service, load, cap, maxStops, maxDist, maxDrive, maxWork, maxEnd, lead }) {
  let count = 0;
  const from = [...new Set(start)];
  const there = new Map(dist ? from.map((s) => [s, fewestMeters(dist, N, s)]) : []);
  const home = new Map(dist && closed ? from.map((s) => [s, fewestMeters(distT, N, s)]) : []);
  for (let x = S; x < N; x++) {
    let fits = false;
    for (let r = 0; r < V && !fits; r++) {
      const out = start[r] * N + x;
      const back = x * N + start[r];
      const drive = time[out] + (closed ? time[back] : 0);
      const work = drive + service[x];
      fits =
        maxStops[r] >= 1 && drive <= maxDrive[r] && work <= maxWork[r] && (!lead || work + lead[x] <= maxEnd[r]) &&
        (!dist || there.get(start[r])[x] + (closed ? home.get(start[r])[x] : 0) <= maxDist[r]) && (!load || load[x] <= cap[r]);
    }
    if (!fits) count++;
  }
  return count;
}

/** Hetzelfde probleem met als kost wat de ritten vol maakt: de tijd, of de km als die grens harder knelt. */
export function scarceProblem(problem, routes) {
  const { maxWork, maxDrive, maxEnd, maxDist, dist, distT, time, timeT, V } = problem;
  const used = evaluate(problem, routes, null).routes.map((r, i) => ({ ...r, i })).filter((r) => r.stops);
  const fullness = (f) => used.reduce((s, r) => s + f(r), 0);
  const byTime = fullness((r) => Math.max(r.work / maxWork[r.i], r.drive / maxDrive[r.i], r.work / maxEnd[r.i]));
  const byKm = dist ? fullness((r) => r.dist / maxDist[r.i]) : 0;
  const table = byKm > byTime ? { cost: dist, costT: distT } : { cost: time, costT: timeT };
  return { ...problem, ...table, fixed: new Float64Array(V), band: null };
}

/** Geef elke stop een rit. Lukt dat niet, omdat de dag te krap is, dan zoveel mogelijk stops. */
async function placeAll(problem, start, target, ms, common) {
  let best = start;
  const until = performance.now() + ms;
  for (const [absent, part] of [[EVERY_STOP, 0.4], [MOST_STOPS, 1]]) {
    if (best.missing <= target || common.signal?.aborted) break;
    const res = await improve(scarceProblem(problem, best.routes), {
      ...common,
      warm: best.routes,
      ms: Math.max(300, (until - performance.now()) * part),
      hot: 0.36,
      absent,
      stopWhen: (e) => e.missing <= target,
    });
    if (res && res.evaluation.missing < best.missing) best = { routes: res.routes, missing: res.evaluation.missing };
  }
  return best;
}

/** Telkens één rit minder proberen, zolang er niet meer stops zonder rit blijven en er tijd is. */
async function fewerRoutes(problem, start, ms, common) {
  const until = performance.now() + ms;
  let best = start;
  for (;;) {
    const e = evaluate(problem, best.routes, null);
    const used = e.routes.map((r, i) => i).filter((i) => e.routes[i].stops);
    const left = until - performance.now();
    if (used.length < 2 || left < 300 || common.signal?.aborted) return best;
    const lightest = used.reduce((a, b) => (e.routes[b].work < e.routes[a].work ? b : a));
    const res = await improve(scarceProblem(problem, best.routes), {
      ...common,
      warm: best.routes.map((list, r) => (r === lightest ? [] : list)),
      vehicles: used.filter((r) => r !== lightest),
      ms: Math.min(left, Math.max(ms / 3, 300)),
      hot: 0.36,
      absent: EVERY_STOP,
      stopWhen: (x) => x.missing <= best.missing,
    });
    if (!res || res.evaluation.missing > best.missing) return best;
    best = { routes: res.routes, missing: res.evaluation.missing };
  }
}

/**
 * Verbeter de oplossing van één zone.
 * @param {object} p { stops, vehicles, end, options, matrix, warm: {routes, unassignedIdx}, ms, threads, signal, onProgress }
 * @returns {Promise<null|{routes:Array, unassignedIdx:number[], better:null|object, search:object}>} null als er geen bruikbare
 *   oplossing is; better is het vertrekpunt zelf als dat meer stops inplande en binnen alle grenzen blijft
 */
export async function refineZone(p) {
  const { stops, vehicles, options, matrix, warm, ms, threads, signal, onProgress, log } = p;
  const started = performance.now();
  const S = matrix.stopOffset;
  const problem = zoneProblem(p);
  const theirs = vehicles.map(() => []);
  for (const r of warm.routes) theirs[r.vehicleIdx] = r.stopIdx.map((i) => i + S);
  const few = options.mode === "max_vehicles";
  const small = Math.max(1, Math.min(threads, Math.ceil(stops.length / 12)));
  // Elke draad zoekt op zijn eigen oplossing: op echte dagen gaf dat kortere ritten dan met meerdere draden aan één werken.
  const common = { threads: small, groups: 1, signal, seed: p.seed ?? 1, log };
  // Eerst elke stop een rit, dan zo nodig minder ritten, en pas daarna zo kort mogelijk.
  const target = hopeless(problem);
  let start = await placeAll(problem, fitted(problem, theirs), target, ms * 0.5, common);
  if (few) start = await fewerRoutes(problem, start, ms * 0.35, common);
  if (signal?.aborted) return null;
  const { routes } = start;
  const used = routes.map((_, r) => r).filter((r) => routes[r].length);
  const everyone = !few || used.length === 0;
  const res = await improve(problem, {
    ...common,
    warm: used.length ? routes : null,
    vehicles: everyone ? null : used,
    ms: Math.max(300, ms - (performance.now() - started)),
    // Iedereen rijdt, tenzij er minder stops dan wagens zijn: een wagen per stop heeft geen zin.
    balance: few ? null : { tolerance: options.balanceTolerance, ...(options.costMode === "distance" ? BALANCE_KM : BALANCE_TIME), useAll: stops.length >= vehicles.length },
    onProgress: onProgress && (({ done, total, routes: best }) => onProgress({ done, total, cost: evaluate(problem, best, null).cost })),
  });
  if (!res) return null;
  // Wie welke stops krijgt, staat nu vast. Per rit telt alleen nog de kortste volgorde.
  const final = few ? res.routes : await shortestOrders(problem, res.routes, common);
  if (signal?.aborted) return null;
  const solution = { routes: scheduleRoutes(final, p), unassignedIdx: [] };
  const placed = new Set(solution.routes.flatMap((r) => r.stopIdx));
  for (let i = 0; i < stops.length; i++) if (!placed.has(i)) solution.unassignedIdx.push(i);
  const wrong = solutionProblem(solution.routes, solution.unassignedIdx, p);
  if (wrong) {
    log?.warn("resultaat van de zoekmotor niet gebruikt", { reason: wrong });
    return null;
  }
  // Kreeg VROOM meer stops ingepland, dan telt dat alleen als zijn ritten zelf binnen alle grenzen blijven.
  const own = { routes: scheduleRoutes(theirs, p), unassignedIdx: [...warm.unassignedIdx] };
  const better = own.unassignedIdx.length < solution.unassignedIdx.length && !solutionProblem(own.routes, own.unassignedIdx, p) ? own : null;
  return {
    ...solution,
    better,
    search: { ms: Math.round(performance.now() - started), iterations: res.iterations, threads: res.threads },
  };
}
