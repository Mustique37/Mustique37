import { planClusters } from "./cluster.js";
import { UpstreamError } from "./http.js";
import { createTimeline, EXPECTED } from "./progress.js";
import { MARGIN_S, refineZone, searchBudgetMs, searchObstacle } from "./refine.js";

// Met drie tabellen (rijtijd, afstand, kost) past een grotere zone niet meer in de aanvraag aan VROOM.
export const MAX_STOPS_THREE_TABLES = 3500;
// Zoveel tijd krijgen alle berekeningen samen; de app wacht hoogstens 20 minuten, met de wachtrij erbij.
const TOTAL_MS = 14 * 60_000;
// Zwijgt VROOM, dan wacht de snelle start hoogstens zo lang en neemt de zoekmotor het over. Een volledige berekening mag zoveel
// langer duren dan de tijd die nog rest: de eerste oplossing van een grote zone valt buiten de tijd die VROOM krijgt.
const QUICK_WAIT_MS = 8 * 60_000;
const EXTRA_WAIT_MS = 4 * 60_000;

const fmtClock = (s) => {
  if (s === null || s === undefined || !Number.isFinite(s)) return null;
  const total = Math.round(s / 60);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

/** 4600 wordt 4.600, los van de taalinstellingen van de container. */
const thousands = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ".");

export class AccountingError extends Error {
  constructor(message) {
    super(message);
    this.code = "accounting_error";
  }
}

/**
 * Tabellen voor één zone: eerst de verschillende vertrekpunten, dan de stops.
 * distances: met zeroDepot wordt de afstand tussen een vertrekpunt en een stop 0, zodat max_distance alleen de km
 * van de eerste tot de laatste stop telt. De rijtijden blijven echt: het werkvenster rekent de rit van en naar het
 * vertrekpunt mee.
 * costs (alleen met depotWeight niet null): de echte meters tussen stops, en de rit van en naar het vertrekpunt met
 * gewicht depotWeight. Zo kiest de optimalisatie een begin dicht bij het depot, zonder dat die km meetellen voor
 * een grens. Zonder eigen kostentabel zou elke eerste stop even goed zijn.
 */
export async function firstToLastMatrix(osrm, vehicles, stops, signal, { zeroDepot = true, depotWeight = null } = {}) {
  const key = (p) => `${p.lat},${p.lng}`;
  const starts = [];
  const startIndex = vehicles.map((v) => {
    let i = starts.findIndex((p) => key(p) === key(v.start));
    if (i < 0) {
      starts.push(v.start);
      i = starts.length - 1;
    }
    return i;
  });
  const { durations, distances } = await osrm.table([...starts, ...stops], { signal });
  const n = starts.length;
  const costs =
    depotWeight === null
      ? null
      : distances.map((row, a) => row.map((v, b) => (a < n || b < n ? Math.round(v * depotWeight) : v)));
  if (zeroDepot) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < distances.length; j++) {
        distances[i][j] = 0;
        distances[j][i] = 0;
      }
    }
  }
  return { durations, distances, costs, startIndex, stopOffset: n };
}

/**
 * Vroegste begin van een levering volgens de startregels.
 * d = rijtijd van het depot naar de stop in seconden. Zonder vroege start kan een stop pas bediend worden
 * door een wagen die op shiftStart vertrekt; met een regel mag de wagen vanaf het vroegere uur vertrekken.
 */
export function earliestServiceS(d, options) {
  let e = options.firstDeliveryS ?? 0;
  if (options.earlyStart?.length) {
    const rule = options.earlyStart.find((r) => d >= r.minDriveS);
    e = Math.max(e, (rule ? rule.startS : options.shiftStart) + d);
  }
  return e;
}

/**
 * Vast werkvenster per wagen na een eerste berekening: het vertrekuur van zijn rit afgerond naar het uur van de
 * startregel, en hoogstens maxRouteDurationS lang. Wagens zonder rit vertrekken op hun gewone uur.
 */
export function startClasses(vehicles, routes, options) {
  const tiers = [...options.earlyStart.map((r) => r.startS), options.shiftStart].sort((a, b) => a - b);
  const tierOf = (s) => tiers.filter((t) => t <= s + 59).at(-1) ?? tiers[0];
  return vehicles.map((v, i) => {
    const r = routes.find((x) => x.vehicleIdx === i);
    const start = r && Number.isFinite(r.startS) ? Math.min(tierOf(r.startS), v.shiftStart) : v.shiftStart;
    return { ...v, shiftStart: start, shiftEnd: Math.min(v.shiftEnd, start + options.maxRouteDurationS), exactWindow: true };
  });
}

/** Stops met het tijdvenster dat volgt uit firstDeliveryAt en earlyStart, met behoud van een eigen venster. */
export async function applyStartRules(request, osrm, signal) {
  const { stops, vehicles, depot, options } = request;
  if (!options.earlyStart?.length && options.firstDeliveryS === null) return stops;
  const fromDepot = options.earlyStart?.length ? (await osrm.fromOne(depot, stops, { signal })).durations : null;
  const latest = Math.max(...vehicles.map((v) => v.shiftEnd));
  return stops.map((s, i) => {
    const e = earliestServiceS(fromDepot ? fromDepot[i] : 0, options);
    const [a, b] = s.timeWindow ?? [0, latest];
    if (e <= a) return s;
    // Mag de levering pas na het laatste uur, dan past de stop in geen enkele rit. Een venster na elke werkdag zegt dat aan VROOM.
    return { ...s, timeWindow: e <= b ? [e, b] : [latest + 1, latest + 1] };
  });
}

/** De km van een rit die meetellen voor de grens, uit de echte trajecten: alles, of alleen van de eerste tot de laatste stop. */
const countedM = (legs, stopCount, zeroDepot) =>
  (zeroDepot ? legs.slice(1, stopCount) : legs).reduce((sum, leg) => sum + Math.ceil(leg.distanceM), 0);

/**
 * De tabel en de route van OSRM kiezen heel soms een andere weg met dezelfde rijtijd. De km verschillen dan, tot ongeveer
 * 2 km op één traject. Zet de echte km van de gekozen trajecten in de tabellen, als die er zijn, en geef de ritten terug die
 * op de echte weg boven de km-grens komen.
 * @param {Array} routes { vehicleIdx, stopIdx } binnen de zone
 * @param {Function} legsOf geeft de echte trajecten van een rit: van het vertrekpunt langs de stops, en terug bij een gesloten rit
 */
export async function correctDistances(routes, legsOf, matrix, { zeroDepot, depotWeight, limitM }) {
  const over = [];
  for (const r of routes) {
    const legs = await legsOf(r);
    if (countedM(legs, r.stopIdx.length, zeroDepot) > limitM) over.push(r);
    if (!matrix) continue;
    const { distances, costs, startIndex, stopOffset: S } = matrix;
    const from = startIndex[r.vehicleIdx];
    const nodes = [from, ...r.stopIdx.map((i) => i + S), from];
    legs.forEach((leg, k) => {
      const [a, b] = [nodes[k], nodes[k + 1]];
      const depot = a < S || b < S;
      const real = Math.ceil(leg.distanceM);
      if (!(depot && zeroDepot)) distances[a][b] = real;
      if (costs) costs[a][b] = depot ? Math.round(real * depotWeight) : real;
    });
  }
  return over;
}

/** Haal de laatste stops van een rit die op de echte weg te lang blijft, tot ze past. Geeft die stops terug. */
async function shorten(route, legsOf, { stops, end, zeroDepot, limitM }) {
  const removed = [];
  for (let legs = await legsOf(route); countedM(legs, route.stopIdx.length, zeroDepot) > limitM; legs = await legsOf(route)) {
    removed.push(route.stopIdx.pop());
    route.arrivals.pop();
    if (!route.stopIdx.length) break;
    const back = end === "depot" ? Math.ceil((await legsOf(route)).at(-1).durationS) : 0;
    route.endS = route.arrivals.at(-1) + stops[route.stopIdx.at(-1)].serviceS + back;
  }
  return removed;
}

/**
 * Voer een volledige optimalisatie uit.
 * Fasen: clustering, per cluster een snelle oplossing van VROOM die de eigen zoekmotor verbetert, en echte afstanden per
 * route met OSRM. Kan de zoekmotor een cluster niet aan, dan rekent VROOM het volledig uit.
 */
export async function runOptimization(request, { vroom, osrm, config, signal, onProgress = () => {}, log }) {
  const started = Date.now();
  const { stops, vehicles, depot, end, options } = request;

  const timeline = createTimeline(onProgress);
  // Hoeveel zones het worden, is nog niet bekend: reken voorlopig op één zone met alle stops.
  timeline.plan([["zones", EXPECTED.zones], ["de rest", EXPECTED.table(stops.length) + EXPECTED.start(stops.length) + searchBudgetMs(options, stops.length, stops.length, vehicles.length)]]);
  timeline.step("zones", { phase: "clustering", message: "Geografische zones berekenen" });
  // Bij kost op km krijgt VROOM een eigen kostentabel. Met een km-grens erbij zijn dat drie tabellen, en die moeten
  // binnen de maximale aanvraaggrootte van VROOM blijven.
  const distanceCost = options.costMode === "distance";
  const needsDistances = Boolean(options.maxFirstToLastKm || options.maxDistanceKm);
  const clusterLimit = distanceCost && needsDistances ? Math.min(options.clusterMaxStops, MAX_STOPS_THREE_TABLES) : options.clusterMaxStops;
  const clusters = planClusters({ ...request, options: { ...options, clusterMaxStops: clusterLimit } }, { averageSpeedKmh: config.averageSpeedKmh });
  log?.info("clusters gepland", { clusters: clusters.length, stops: stops.length, vehicles: vehicles.length });

  // Tijdvensters volgens de startregels; de oorspronkelijke stops blijven voor de uitvoer.
  const solveStops = await applyStartRules(request, osrm, signal);
  // Eigen tabellen: 0 km tussen vertrekpunt en stops wanneer die km niet mogen tellen, en bij kost op km een
  // eigen kostentabel. Tellen de depot-km mee, dan wegen ze volledig; anders met depotKmWeight.
  const zeroDepot = Boolean(options.maxFirstToLastKm) || options.countDepotKm === false;
  const useMatrix = zeroDepot || distanceCost;
  const depotWeight = distanceCost ? (options.countDepotKm === false ? options.depotKmWeight : 1) : null;

  // De echte weg van een rit, één keer opgevraagd: voor de controle op de km-grens en voor het antwoord.
  const roads = new Map();
  const roadOf = async (vehicle, list) => {
    const key = JSON.stringify([vehicle.id, ...list.map((s) => s.id)]);
    if (!roads.has(key)) {
      const points = [vehicle.start, ...list, ...(end === "depot" ? [vehicle.start] : [])];
      roads.set(key, await osrm.route(points, { includeGeometry: options.includeGeometry, signal }));
    }
    return roads.get(key);
  };
  const limitM = (options.maxFirstToLastKm ?? options.maxDistanceKm ?? Infinity) * 1000;
  // Zo lang duurt een rit hoogstens. De terugweg naar het vertrekpunt kan op de echte weg iets langer zijn dan in de tabel.
  const longestS = options.maxRouteDurationS ? options.maxRouteDurationS - (end === "depot" ? MARGIN_S : 0) : Infinity;
  const withinDay = (list) => list.map((v) => ({ ...v, shiftEnd: Math.min(v.shiftEnd, v.shiftStart + longestS) }));

  const routes = [];
  const unassigned = [];
  let balanceRelaxedZones = 0;
  let searched = null;
  // Antwoordt VROOM niet, dan wachten de volgende zones daar niet opnieuw op.
  let silent = false;
  const leftS = () => Math.max(10, Math.round((started + TOTAL_MS - Date.now()) / 1000));
  const fullMs = (count) => Math.min(EXPECTED.full(count), (options.timeLimitS ?? Infinity) * 1000, leftS() * 1000);
  // Alles wat nog komt, met de verwachte duur: zo klopt het percentage van bij het begin.
  timeline.plan([
    ...clusters.flatMap((c, n) => {
      const size = c.stopIdx.length;
      const own = !searchObstacle({ stops: c.stopIdx.map((i) => stops[i]), vehicles: c.vehicleIdx.map((i) => vehicles[i]), options, config });
      return [
        ...(useMatrix || own ? [[`tabel ${n}`, EXPECTED.table(size)]] : []),
        ...(own ? [[`start ${n}`, EXPECTED.start(size)], [`zoeken ${n}`, searchBudgetMs(options, size, stops.length, c.vehicleIdx.length) * 1.03]] : [[`volledig ${n}`, fullMs(size)]]),
      ];
    }),
    ["afstanden", EXPECTED.roads(Math.min(vehicles.length, stops.length))],
  ]);
  for (const [n, cluster] of clusters.entries()) {
    const zone = { phase: "optimalisatie", done: n, total: clusters.length };
    const named = clusters.length > 1 ? `Zone ${n + 1} van ${clusters.length}: ` : "";
    const say = (text) => (named ? `${named}${text}` : `${text[0].toUpperCase()}${text.slice(1)}`);
    const cStops = cluster.stopIdx.map((i) => solveStops[i]);
    const cVehicles = cluster.vehicleIdx.map((i) => vehicles[i]);
    const ownStops = cluster.stopIdx.map((i) => stops[i]);
    let obstacle = searchObstacle({ stops: ownStops, vehicles: cVehicles, options, config });
    let table;
    if (useMatrix || !obstacle) {
      timeline.step(`tabel ${n}`, { ...zone, message: say(`afstanden tussen ${thousands(cStops.length)} stops berekenen`) });
      try {
        table = await firstToLastMatrix(osrm, cVehicles, cStops, signal, { zeroDepot, depotWeight });
      } catch (err) {
        // Zonder eigen tabellen kan VROOM nog zelf de rijtijden opvragen, als de opdracht geen eigen kost of km-grens heeft.
        // Is OSRM weg, dan kan VROOM ook niets.
        if (useMatrix || ["cancelled", "upstream_timeout", "upstream_unreachable"].includes(err.code)) throw err;
        obstacle = `geen afstandstabel: ${err.code ?? err.name}`;
      }
    }
    // VROOM krijgt dezelfde tabellen mee. Dat spaart een tweede berekening in OSRM, en een adres zonder weg houdt de rest
    // niet tegen. Zonder tabellen vraagt VROOM de rijtijden zelf op.
    const matrix = table;
    const solveZone = async (zoneVehicles, zoneOptions = options, explorationLevel = undefined, quick = false) => {
      const limited = { ...zoneOptions, timeLimitS: zoneOptions.timeLimitS ? Math.min(zoneOptions.timeLimitS, leftS()) : zoneOptions.timeLimitS };
      const solve = (level) => {
        const waitMs = Math.min(quick ? QUICK_WAIT_MS : Infinity, leftS() * 1000 + EXTRA_WAIT_MS);
        return vroom.solve({ stops: cStops, vehicles: zoneVehicles, depot, end, options: limited, signal, matrix, explorationLevel: level, waitMs });
      };
      try {
        return await solve(explorationLevel);
      } catch (err) {
        if (err.code === "cancelled" || !(err instanceof UpstreamError) || !err.retryable) throw err;
        // Zwijgt VROOM bij de snelle start, dan neemt de zoekmotor het over.
        if (quick && err.code === "upstream_timeout") throw err;
        log?.warn("zone opnieuw met lager zoekniveau", { zone: n + 1, reason: err.code });
        return solve(0);
      }
    };
    // Een extra poging om de oplossing beter te maken. Lukt ze niet, dan blijft de oplossing die er al is.
    const extra = async (zoneVehicles, zoneOptions) => {
      timeline.step(`extra ${n}`, { ...zone, message: say("ritten opnieuw berekenen") }, fullMs(cStops.length));
      try {
        return await solveZone(zoneVehicles, zoneOptions);
      } catch (err) {
        if (err.code === "cancelled") throw err;
        log?.warn("extra berekening mislukt", { zone: n + 1, reason: err.code ?? err.name });
        return null;
      }
    };
    const ms = searchBudgetMs(options, cStops.length, stops.length, cVehicles.length);
    const refine = (from, budget, report) =>
      refineZone({ stops: ownStops, vehicles: cVehicles, end, options, matrix: table, warm: from, ms: budget, threads: config.searchThreads, signal, log, onProgress: report });
    let solution = null;
    let reserve = null;
    let finalVehicles = cVehicles;
    let chosen = options;
    if (obstacle) log?.info("zone zonder zoekmotor", { zone: n + 1, reason: obstacle });
    else {
      // Een snelle oplossing van VROOM als vertrekpunt; de zoekmotor doet het echte werk. Zonder VROOM begint die van nul: een
      // storing daar kost zo geen planning.
      let warm = { routes: [], unassignedIdx: cStops.map((_, i) => i) };
      if (!silent) {
        timeline.step(`start ${n}`, { ...zone, message: say("eerste ritten maken") });
        try {
          warm = await solveZone(withinDay(cVehicles), { ...options, timeLimitS: Math.min(options.timeLimitS ?? 60, 60) }, Math.min(options.explorationLevel, 2), true);
        } catch (err) {
          if (err.code === "cancelled") throw err;
          silent = err.code === "upstream_timeout";
          log?.warn("geen vertrekpunt van VROOM", { zone: n + 1, reason: err.code ?? err.name });
        }
      }
      timeline.step(`zoeken ${n}`, { ...zone, message: say("ritten verbeteren") });
      try {
        solution = await refine(warm, ms, ({ cost }) =>
          timeline.note({ message: say(`ritten verbeteren, nu ${distanceCost ? `${thousands(cost / 1000)} km` : `${thousands(cost / 3600)} uur rijden`}`) }),
        );
      } catch (err) {
        // Een fout in de eigen zoekmotor kost nooit een planning: VROOM rekent het dan volledig uit.
        if (!signal?.aborted) log?.error("zoekmotor mislukt", { zone: n + 1, reason: err.message });
      }
      if (signal?.aborted) throw new UpstreamError("search", "Opdracht geannuleerd", { code: "cancelled" });
      if (solution?.better) {
        reserve = solution.better;
        log?.info("VROOM plande meer stops in, volledige berekening", { zone: n + 1, zoekmotor: solution.unassignedIdx.length, vroom: reserve.unassignedIdx.length });
        solution = null;
      }
    }
    // Zonder oplossing van de zoekmotor rekent VROOM volledig. Anders is de zone klaar: de zoekmotor bewaakt alle grenzen en de
    // verdeling van het werk zelf.
    if (!solution) {
      timeline.skip(`start ${n}`, `zoeken ${n}`);
      timeline.step(`volledig ${n}`, { ...zone, message: say("ritten berekenen") }, fullMs(cStops.length));
      try {
        if (options.maxRouteDurationS && options.earlyStart?.length) {
          // Twee stappen: eerst bepalen welke ritten vroeg vertrekken, daarna krijgt elke wagen het venster van zijn
          // vertrekuur, hoogstens maxRouteDurationS lang. Zo is een rit die om 05:00 vertrekt ook vroeger klaar.
          const quick = { ...options, timeLimitS: Math.min(options.timeLimitS ?? 300, 300) };
          const first = await solveZone(cVehicles, quick, Math.min(options.explorationLevel, 2));
          finalVehicles = startClasses(cVehicles, first.routes, { ...options, maxRouteDurationS: longestS });
        } else finalVehicles = withinDay(cVehicles);
        solution = await solveZone(finalVehicles);
      } catch (err) {
        // Een storing bij VROOM kost geen planning als er al een geldige is.
        if (err.code === "cancelled" || !reserve) throw err;
        log?.warn("volledige berekening mislukt, het eerste plan van VROOM blijft", { zone: n + 1, reason: err.code ?? err.name });
        solution = reserve;
      }
    }
    // De balans is een voorkeur, geen harde grens. Blijven er stops over terwijl alleen de balans een maximum aantal
    // stops per rit oplegt, dan opnieuw zonder dat maximum, en de oplossing met de meeste ingeplande stops houden.
    if (!solution.search && solution.unassignedIdx.length > 0 && options.mode === "all_vehicles" && options.balanceTolerance != null && !options.maxStopsPerRoute) {
      const loose = { ...options, balanceTolerance: null };
      const free = await extra(finalVehicles, loose);
      if (free && free.unassignedIdx.length < solution.unassignedIdx.length) {
        log?.info("balans losgelaten om meer stops in te plannen", { zone: n + 1, voor: solution.unassignedIdx.length, na: free.unassignedIdx.length });
        solution = free;
        chosen = loose;
        balanceRelaxedZones++;
      }
    }
    // "Alle wagens": met de rit van en naar het depot in de kost kiest VROOM soms minder wagens. Dan nog eens met
    // hoogstens het gemiddelde aantal stops per wagen, zodat iedereen rijdt, zolang er niet meer stops overblijven.
    if (!solution.search && options.mode === "all_vehicles" && depotWeight > 0 && cStops.length >= cVehicles.length && solution.routes.length < cVehicles.length) {
      const strict = { ...options, balanceTolerance: 0 };
      const spread = await extra(finalVehicles, strict);
      if (spread && spread.unassignedIdx.length <= solution.unassignedIdx.length && spread.routes.length > solution.routes.length) {
        log?.info("verdeeld over meer wagens", { zone: n + 1, voor: solution.routes.length, na: spread.routes.length });
        solution = spread;
        chosen = strict;
      }
    }
    // Bleven er bij de volledige berekening meer stops over dan bij de snelle, dan telt de snelle.
    if (reserve && reserve.unassignedIdx.length < solution.unassignedIdx.length) solution = reserve;

    // De km-grens geldt op de echte weg, wie de ritten ook maakte. Komt een rit erboven, dan opnieuw met de juiste km in de
    // tabel: de zoekmotor hoogstens drie keer, VROOM één keer. Helpt dat niet, dan vallen er stops van die rit af.
    const legsOf = async (r) => (await roadOf(cVehicles[r.vehicleIdx], r.stopIdx.map((i) => ownStops[i]))).legs;
    for (let turn = 1; Number.isFinite(limitM); turn++) {
      const over = await correctDistances(solution.routes, legsOf, table, { zeroDepot, depotWeight, limitM });
      if (!over.length) break;
      let next = null;
      if (solution.search && turn <= 3) {
        const before = solution.search;
        const again = Math.min(20_000, Math.max(1000, ms * 0.15));
        timeline.step(`grens ${n}`, { ...zone, message: say("ritten binnen de km-grens brengen") }, again * 1.03);
        next = await refine(solution, again).catch(() => null);
        if (signal?.aborted) throw new UpstreamError("search", "Opdracht geannuleerd", { code: "cancelled" });
        if (next) next.search = { ...before, ms: before.ms + next.search.ms, iterations: before.iterations + next.search.iterations };
      } else if (!solution.search && table && turn === 1) next = await extra(finalVehicles, chosen);
      // Blijven er dan meer stops over dan wanneer elke te lange rit er één verliest, dan is dat laatste beter.
      if (next && next.unassignedIdx.length > solution.unassignedIdx.length + over.length) next = null;
      log?.info("rit boven de km-grens op de echte weg", { zone: n + 1, ritten: over.length, opnieuw: Boolean(next) });
      if (next) {
        solution = next;
        continue;
      }
      for (const r of over) solution.unassignedIdx.push(...(await shorten(r, legsOf, { stops: ownStops, end, zeroDepot, limitM })));
      solution.routes = solution.routes.filter((r) => r.stopIdx.length);
      break;
    }
    if (solution.search) {
      const { ms, iterations, threads } = solution.search;
      searched = { ms: (searched?.ms ?? 0) + ms, iterations: (searched?.iterations ?? 0) + iterations };
      log?.info("zone verbeterd", { zone: n + 1, stops: cStops.length, zonderRit: solution.unassignedIdx.length, ms, iterations, threads });
    }
    for (const r of solution.routes) {
      routes.push({
        vehicle: cVehicles[r.vehicleIdx],
        stopIdx: r.stopIdx.map((i) => cluster.stopIdx[i]),
        arrivals: r.arrivals,
        startS: r.startS,
        endS: r.endS,
      });
    }
    for (const i of solution.unassignedIdx) {
      unassigned.push({ id: stops[cluster.stopIdx[i]].id, reason: "Niet inplanbaar binnen de grenzen van tijd, capaciteit of aantal stops" });
    }
  }

  // Controle: iedere stop exact één keer ingepland of als niet ingepland gemeld.
  const seen = new Map();
  for (const r of routes) for (const i of r.stopIdx) seen.set(stops[i].id, (seen.get(stops[i].id) ?? 0) + 1);
  for (const u of unassigned) seen.set(u.id, (seen.get(u.id) ?? 0) + 1);
  const missing = stops.filter((s) => !seen.has(s.id)).length;
  const doubles = [...seen.values()].filter((c) => c > 1).length;
  if (missing || doubles) {
    throw new AccountingError(`Controle mislukt: ${missing} stops ontbreken en ${doubles} stops staan dubbel`);
  }

  // Echte wegafstanden per route, inclusief eerste tot laatste stop.
  const resultRoutes = [];
  timeline.step("afstanden", { phase: "afstanden", done: 0, total: routes.length, message: "Km en rijtijd per rit" }, EXPECTED.roads(routes.length));
  for (const [n, r] of routes.entries()) {
    timeline.note({ done: n, message: `Km en rijtijd van rit ${n + 1} van ${routes.length}` });
    const routeStops = r.stopIdx.map((i) => stops[i]);
    const road = await roadOf(r.vehicle, routeStops);
    const legs = road.legs;
    const m = routeStops.length;
    let cumulative = 0;
    const stopsOut = routeStops.map((s, j) => {
      cumulative += legs[j]?.distanceM ?? 0;
      return {
        id: s.id,
        parcels: s.parcels,
        arrivalS: r.arrivals[j] ?? null,
        eta: fmtClock(r.arrivals[j]),
        legDistanceM: Math.round(legs[j]?.distanceM ?? 0),
        cumulativeDistanceM: Math.round(cumulative),
      };
    });
    const depotToFirstM = legs[0]?.distanceM ?? 0;
    const depotToFirstS = legs[0]?.durationS ?? 0;
    const firstToLastM = legs.slice(1, m).reduce((s, l) => s + l.distanceM, 0);
    const firstToLastS = legs.slice(1, m).reduce((s, l) => s + l.durationS, 0);
    const lastToEndM = end === "depot" ? legs[m]?.distanceM ?? 0 : 0;
    const serviceS = routeStops.reduce((s, x) => s + x.serviceS, 0);
    resultRoutes.push({
      vehicleId: r.vehicle.id,
      stopCount: m,
      parcelCount: routeStops.reduce((s, x) => s + x.parcels, 0),
      distanceM: Math.round(road.distanceM),
      drivingS: Math.round(road.durationS),
      serviceS,
      durationS: r.endS !== null && r.startS !== null ? r.endS - r.startS : Math.round(road.durationS + serviceS),
      startTime: fmtClock(r.startS),
      endTime: fmtClock(r.endS),
      // Km die meetellen: zonder de rit van en naar het vertrekpunt wanneer countDepotKm false is.
      countedDistanceM: Math.round(options.countDepotKm === false ? firstToLastM : road.distanceM),
      depotToFirstM: Math.round(depotToFirstM),
      depotToFirstS: Math.round(depotToFirstS),
      firstToLastM: Math.round(firstToLastM),
      firstToLastS: Math.round(firstToLastS),
      lastToEndM: Math.round(lastToEndM),
      stops: stopsOut,
      geometry: road.geometry,
    });
  }

  resultRoutes.sort((a, b) => a.vehicleId.localeCompare(b.vehicleId, "nl", { numeric: true }));
  const summary = {
    engine: searched ? "vroom+search" : "vroom",
    // Rekentijd en aantal stappen van de eigen zoekmotor, en de kortste en langste rit: zo is de verdeling te zien.
    searchMs: searched?.ms ?? 0,
    searchIterations: searched?.iterations ?? 0,
    shortestRouteS: resultRoutes.length ? Math.min(...resultRoutes.map((r) => r.durationS)) : null,
    longestRouteS: resultRoutes.length ? Math.max(...resultRoutes.map((r) => r.durationS)) : null,
    stops: stops.length,
    assigned: stops.length - unassigned.length,
    unassigned: unassigned.length,
    parcels: stops.reduce((s, x) => s + x.parcels, 0),
    vehiclesAvailable: vehicles.length,
    vehiclesUsed: resultRoutes.length,
    clusters: clusters.length,
    distanceM: resultRoutes.reduce((s, r) => s + r.distanceM, 0),
    countedDistanceM: resultRoutes.reduce((s, r) => s + r.countedDistanceM, 0),
    firstToLastM: resultRoutes.reduce((s, r) => s + r.firstToLastM, 0),
    drivingS: resultRoutes.reduce((s, r) => s + r.drivingS, 0),
    serviceS: resultRoutes.reduce((s, r) => s + r.serviceS, 0),
    latestEndTime: resultRoutes.map((r) => r.endTime).filter(Boolean).sort().at(-1) ?? null,
    earliestStartTime: resultRoutes.map((r) => r.startTime).filter(Boolean).sort()[0] ?? null,
    // Aantal deelgebieden waar de balans losgelaten werd om alle stops in te plannen.
    balanceRelaxed: balanceRelaxedZones,
    computeMs: Date.now() - started,
  };
  timeline.done({ phase: "klaar", message: "Planning klaar" });
  return { summary, routes: resultRoutes, unassigned };
}
