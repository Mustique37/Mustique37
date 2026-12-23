import { planClusters } from "./cluster.js";
import { UpstreamError } from "./http.js";
import { refineZone, searchBudgetMs, searchObstacle } from "./refine.js";

// Met drie tabellen (rijtijd, afstand, kost) past een grotere zone niet meer in de aanvraag aan VROOM.
export const MAX_STOPS_THREE_TABLES = 3500;
// Zoveel tijd krijgen alle berekeningen samen; de app wacht hoogstens 20 minuten, met de wachtrij erbij.
const TOTAL_MS = 14 * 60_000;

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
    return { ...s, timeWindow: [Math.min(e, b), b] };
  });
}

/**
 * Voer een volledige optimalisatie uit.
 * Fasen: clustering, per cluster een snelle oplossing van VROOM die de eigen zoekmotor verbetert, en echte afstanden per
 * route met OSRM. Kan de zoekmotor een cluster niet aan, dan rekent VROOM het volledig uit.
 */
export async function runOptimization(request, { vroom, osrm, config, signal, onProgress = () => {}, log }) {
  const started = Date.now();
  const { stops, vehicles, depot, end, options } = request;

  onProgress({ phase: "clustering", percent: 2, message: "Geografische zones berekenen" });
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

  const routes = [];
  const unassigned = [];
  let balanceRelaxedZones = 0;
  let searched = null;
  const leftS = () => Math.max(10, Math.round((started + TOTAL_MS - Date.now()) / 1000));
  for (const [n, cluster] of clusters.entries()) {
    onProgress({
      phase: "optimalisatie",
      percent: 5 + Math.round((80 * n) / clusters.length),
      done: n,
      total: clusters.length,
      message: `Zone ${n + 1} van ${clusters.length} optimaliseren`,
    });
    const cStops = cluster.stopIdx.map((i) => solveStops[i]);
    const cVehicles = cluster.vehicleIdx.map((i) => vehicles[i]);
    const ownStops = cluster.stopIdx.map((i) => stops[i]);
    const obstacle = searchObstacle({ stops: ownStops, vehicles: cVehicles, options, config });
    const table = useMatrix || !obstacle ? await firstToLastMatrix(osrm, cVehicles, cStops, signal, { zeroDepot, depotWeight }) : undefined;
    // Zonder eigen tabellen vraagt VROOM de rijtijden zelf op; dat houdt de aanvraag klein.
    const matrix = useMatrix ? table : undefined;
    const solveZone = async (zoneVehicles, zoneOptions = options, explorationLevel = undefined) => {
      const limited = { ...zoneOptions, timeLimitS: zoneOptions.timeLimitS ? Math.min(zoneOptions.timeLimitS, leftS()) : zoneOptions.timeLimitS };
      try {
        return await vroom.solve({ stops: cStops, vehicles: zoneVehicles, depot, end, options: limited, signal, matrix, explorationLevel });
      } catch (err) {
        if (err.code === "cancelled" || !(err instanceof UpstreamError) || !err.retryable) throw err;
        log?.warn("zone opnieuw met lager zoekniveau", { zone: n + 1, reason: err.code });
        return vroom.solve({ stops: cStops, vehicles: zoneVehicles, depot, end, options: limited, signal, explorationLevel: 0, matrix });
      }
    };
    let solution = null;
    let finalVehicles = cVehicles;
    if (!obstacle) {
      // Een snelle oplossing van VROOM als vertrekpunt; de zoekmotor doet het echte werk.
      const warm = await solveZone(cVehicles, { ...options, timeLimitS: Math.min(options.timeLimitS ?? 60, 60) }, Math.min(options.explorationLevel, 2));
      const ms = searchBudgetMs(options, cStops.length, stops.length, cVehicles.length);
      const label = `Zone ${n + 1} van ${clusters.length} verbeteren`;
      solution = await refineZone({
        stops: ownStops, vehicles: cVehicles, end, options, matrix: table, warm, ms, threads: config.searchThreads, signal, log,
        onProgress: ({ done, total, cost }) =>
          onProgress({
            phase: "optimalisatie",
            percent: 5 + Math.round((80 * (n + done / total)) / clusters.length),
            done: n,
            total: clusters.length,
            message: `${label}: ${distanceCost ? `${thousands(cost / 1000)} km` : `${thousands(cost / 3600)} uur rijden`}`,
          }),
      });
      if (signal?.aborted) throw new UpstreamError("search", "Opdracht geannuleerd", { code: "cancelled" });
      if (solution) {
        searched = { ms: (searched?.ms ?? 0) + solution.search.ms, iterations: (searched?.iterations ?? 0) + solution.search.iterations };
        log?.info("zone verbeterd", { zone: n + 1, stops: cStops.length, ms: solution.search.ms, iterations: solution.search.iterations, threads: solution.search.threads });
      }
    } else log?.info("zone zonder zoekmotor", { zone: n + 1, reason: obstacle });
    if (solution) {
      // Klaar: de zoekmotor bewaakt alle grenzen en de verdeling van het werk zelf.
    } else if (options.maxRouteDurationS && options.earlyStart?.length) {
      // Twee stappen: eerst bepalen welke ritten vroeg vertrekken, daarna krijgt elke wagen het venster van zijn
      // vertrekuur, hoogstens maxRouteDurationS lang. Zo is een rit die om 05:00 vertrekt ook vroeger klaar.
      const quick = { ...options, timeLimitS: Math.min(options.timeLimitS ?? 300, 300) };
      const first = await solveZone(cVehicles, quick, Math.min(options.explorationLevel, 2));
      finalVehicles = startClasses(cVehicles, first.routes, options);
      solution = await solveZone(finalVehicles);
    } else if (options.maxRouteDurationS) {
      finalVehicles = cVehicles.map((v) => ({ ...v, shiftEnd: Math.min(v.shiftEnd, v.shiftStart + options.maxRouteDurationS) }));
      solution = await solveZone(finalVehicles);
    } else {
      solution = await solveZone(cVehicles);
    }
    // De balans is een voorkeur, geen harde grens. Blijven er stops over terwijl alleen de balans een maximum aantal
    // stops per rit oplegt, dan opnieuw zonder dat maximum, en de oplossing met de meeste ingeplande stops houden.
    if (!solution.search && solution.unassignedIdx.length > 0 && options.mode === "all_vehicles" && options.balanceTolerance != null && !options.maxStopsPerRoute) {
      const free = await solveZone(finalVehicles, { ...options, balanceTolerance: null });
      if (free.unassignedIdx.length < solution.unassignedIdx.length) {
        log?.info("balans losgelaten om meer stops in te plannen", { zone: n + 1, voor: solution.unassignedIdx.length, na: free.unassignedIdx.length });
        solution = free;
        balanceRelaxedZones++;
      }
    }
    // "Alle wagens": met de rit van en naar het depot in de kost kiest VROOM soms minder wagens. Dan nog eens met
    // hoogstens het gemiddelde aantal stops per wagen, zodat iedereen rijdt, zolang er niet meer stops overblijven.
    if (!solution.search && options.mode === "all_vehicles" && depotWeight > 0 && cStops.length >= cVehicles.length && solution.routes.length < cVehicles.length) {
      const spread = await solveZone(finalVehicles, { ...options, balanceTolerance: 0 });
      if (spread.unassignedIdx.length <= solution.unassignedIdx.length && spread.routes.length > solution.routes.length) {
        log?.info("verdeeld over meer wagens", { zone: n + 1, voor: solution.routes.length, na: spread.routes.length });
        solution = spread;
      }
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
  for (const [n, r] of routes.entries()) {
    onProgress({
      phase: "afstanden",
      percent: 85 + Math.round((14 * n) / Math.max(1, routes.length)),
      done: n,
      total: routes.length,
      message: `Afstanden route ${n + 1} van ${routes.length}`,
    });
    const routeStops = r.stopIdx.map((i) => stops[i]);
    const points = [r.vehicle.start, ...routeStops];
    if (end === "depot") points.push(depot);
    const road = await osrm.route(points, { includeGeometry: options.includeGeometry, signal });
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
  onProgress({ phase: "klaar", percent: 100, message: "Planning klaar" });
  return { summary, routes: resultRoutes, unassigned };
}
