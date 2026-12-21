import { requestJson, UpstreamError } from "./http.js";

// Client voor VROOM (vroom-express). Bouwt het probleem op met enkel coördinaten
// en volgnummers: geen namen, adressen of telefoonnummers gaan naar VROOM.
export function createVroomClient(config) {
  async function health() {
    const started = Date.now();
    try {
      const { status } = await requestJson("vroom", `${config.vroomUrl}/health`, { timeoutMs: 10_000, retries: 0 });
      return { ok: status === 200, latencyMs: Date.now() - started, error: status === 200 ? null : `HTTP ${status}` };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, error: err.message };
    }
  }

  /**
   * Los één deelprobleem op.
   * @param {object} p
   * @param {Array} p.stops    genormaliseerde stops van deze cluster
   * @param {Array} p.vehicles genormaliseerde voertuigen van deze cluster
   */
  async function solve({ stops, vehicles, depot, end, options, signal, explorationLevel, matrix }) {
    const useCapacity = vehicles.some((v) => v.capacity);
    const jobs = stops.map((s, i) => {
      const job = matrix
        ? { id: i + 1, location_index: matrix.stopOffset + i, service: s.serviceS }
        : { id: i + 1, location: [s.lng, s.lat], service: s.serviceS };
      if (useCapacity) job.delivery = [s.parcels];
      if (s.timeWindow) job.time_windows = [s.timeWindow];
      return job;
    });

    const perVehicle = Math.ceil(stops.length / vehicles.length);
    const balanced =
      options.mode === "all_vehicles" ? Math.max(1, Math.ceil(perVehicle * (1 + options.balanceTolerance))) : null;
    const maxTasks = options.maxStopsPerRoute
      ? Math.min(balanced ?? Infinity, options.maxStopsPerRoute)
      : balanced;

    const vroomVehicles = vehicles.map((v, i) => {
      const vehicle = { id: i + 1, profile: "car", time_window: [v.shiftStart, v.shiftEnd] };
      if (matrix) {
        vehicle.start_index = matrix.startIndex[i];
        if (end === "depot") vehicle.end_index = matrix.startIndex[i];
      } else {
        vehicle.start = [v.start.lng, v.start.lat];
        if (end === "depot") vehicle.end = [v.start.lng, v.start.lat];
      }
      if (useCapacity) vehicle.capacity = [v.capacity ?? 1_000_000];
      if (maxTasks) vehicle.max_tasks = maxTasks;
      if (options.maxDrivingTimeS) vehicle.max_travel_time = options.maxDrivingTimeS;
      if (matrix && options.maxFirstToLastKm) vehicle.max_distance = options.maxFirstToLastKm * 1000;
      else if (options.maxDistanceKm) vehicle.max_distance = options.maxDistanceKm * 1000;
      // In de modus "zo weinig mogelijk wagens" kost elke gebruikte wagen extra.
      if (options.mode === "max_vehicles") vehicle.costs = { fixed: 36_000 };
      return vehicle;
    });

    const vroomOptions = { g: false, x: explorationLevel ?? options.explorationLevel, t: config.vroomThreads };
    if (options.timeLimitS) vroomOptions.l = options.timeLimitS;

    const { status, data } = await requestJson(
      "vroom",
      `${config.vroomUrl}/`,
      {
        method: "POST",
        body: {
          jobs,
          vehicles: vroomVehicles,
          options: vroomOptions,
          ...(matrix ? { matrices: { car: { durations: matrix.durations, distances: matrix.distances } } } : {}),
        },
        timeoutMs: config.vroomTimeoutMs,
        retries: 1,
        signal,
      },
    );
    if (status !== 200 || !data || data.code !== 0) {
      const code = data?.code;
      const reason =
        code === 2 ? "ongeldige invoer" : code === 3 ? "routeringsfout in OSRM" : code === 4 ? "te groot" : "interne fout";
      throw new UpstreamError("vroom", `VROOM kon dit deel niet oplossen: ${reason}`, {
        status,
        retryable: code === 1 || code === 3,
        code: "optimization_failed",
      });
    }

    const routes = (data.routes ?? []).map((r) => ({
      vehicleIdx: r.vehicle - 1,
      stopIdx: r.steps.filter((s) => s.type === "job").map((s) => s.id - 1),
      arrivals: r.steps.filter((s) => s.type === "job").map((s) => s.arrival),
      startS: r.steps.find((s) => s.type === "start")?.arrival ?? null,
      endS: r.steps.at(-1)?.arrival ?? null,
    }));
    const unassignedIdx = (data.unassigned ?? []).map((u) => u.id - 1);
    return { routes, unassignedIdx, summary: data.summary ?? null };
  }

  return { health, solve };
}
