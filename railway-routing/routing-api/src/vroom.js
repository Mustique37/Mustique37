import { requestJson, UpstreamError } from "./http.js";
import { MARGIN_M, MARGIN_S } from "./refine.js";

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
   * @param {number} [p.waitMs] zo lang wachten op een antwoord, hoogstens VROOM_TIMEOUT_MS
   */
  async function solve({ stops, vehicles, depot, end, options, signal, explorationLevel, matrix, waitMs = Infinity }) {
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
      options.mode === "all_vehicles" && options.balanceTolerance != null
        ? Math.max(1, Math.ceil(perVehicle * (1 + options.balanceTolerance)))
        : null;
    const maxTasks = options.maxStopsPerRoute
      ? Math.min(balanced ?? Infinity, options.maxStopsPerRoute)
      : balanced;

    // Verre ritten mogen vroeger vertrekken; de tijdvensters van de stops bewaken wie dat echt mag.
    const earliestStart = Math.min(...(options.earlyStart ?? []).map((r) => r.startS), Infinity);
    const distanceCost = options.costMode === "distance";
    const vroomVehicles = vehicles.map((v, i) => {
      // exactWindow: tweede stap van een berekening met maxRouteDurationS, het venster ligt dan vast per wagen.
      const from = v.exactWindow ? v.shiftStart : Math.min(v.shiftStart, earliestStart);
      const vehicle = { id: i + 1, profile: "car", time_window: [from, v.shiftEnd] };
      if (matrix) {
        vehicle.start_index = matrix.startIndex[i];
        if (end === "depot") vehicle.end_index = matrix.startIndex[i];
      } else {
        vehicle.start = [v.start.lng, v.start.lat];
        if (end === "depot") vehicle.end = [v.start.lng, v.start.lat];
      }
      if (useCapacity) vehicle.capacity = [v.capacity ?? 1_000_000];
      if (maxTasks) vehicle.max_tasks = maxTasks;
      if (options.maxDrivingTimeS) vehicle.max_travel_time = options.maxDrivingTimeS - MARGIN_S;
      const km = (matrix && options.maxFirstToLastKm) || options.maxDistanceKm;
      if (km) vehicle.max_distance = km * 1000 - MARGIN_M;
      // Kost op km: de eigen kostentabel in meters telt dan als kost. per_hour en per_km mogen er niet bij (VROOM
      // weigert per_hour en negeert per_km). Zonder eigen tabel: 1 per meter. Anders 1 per seconde, de standaard.
      if (distanceCost && !matrix?.costs) vehicle.costs = { per_hour: 0, per_km: 1000 };
      // In de modus "zo weinig mogelijk wagens" kost elke gebruikte wagen extra: 10 uur of 10.000 km.
      if (options.mode === "max_vehicles") vehicle.costs = { ...vehicle.costs, fixed: distanceCost ? 10_000_000 : 36_000 };
      return vehicle;
    });

    // VROOM weigert een opdracht zodra het aantal ritten en stops maal het duurste traject boven 2^32 komt. Een onbereikbaar
    // adres mag de rest niet tegenhouden: begrens dat traject, het past dan nog altijd in geen enkel werkvenster.
    const cap = Math.floor(4_000_000_000 / (jobs.length + 2 * vehicles.length + 2));
    const capped = (m) => m.map((row) => (row.some((v) => v > cap) ? row.map((v) => Math.min(v, cap)) : row));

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
          ...(matrix
            ? {
                matrices: {
                  car: {
                    durations: capped(matrix.durations),
                    // Afstanden zijn alleen nodig voor max_distance; weglaten houdt de aanvraag klein.
                    ...(vroomVehicles.some((v) => v.max_distance) ? { distances: matrix.distances } : {}),
                    ...(matrix.costs ? { costs: capped(matrix.costs) } : {}),
                  },
                },
              }
            : {}),
        },
        timeoutMs: Math.min(config.vroomTimeoutMs, waitMs),
        retries: 1,
        // Na een time-out kan VROOM nog aan de eerste aanvraag rekenen: dan niet dezelfde berekening ernaast starten.
        retryTimeout: false,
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

    const routes = (data.routes ?? []).map((r) => {
      const jobs = r.steps.filter((s) => s.type === "job");
      const begin = (s) => s.arrival + (s.waiting_time ?? 0);
      const first = jobs[0];
      const last = r.steps.at(-1);
      return {
        vehicleIdx: r.vehicle - 1,
        stopIdx: jobs.map((s) => s.id - 1),
        // Begin van elke levering, na eventueel wachten op het tijdvenster.
        arrivals: jobs.map(begin),
        // Vertrek zo laat als mogelijk: wachten op de eerste levering gebeurt in het depot, niet bij de klant.
        startS: first ? begin(first) - (first.duration ?? 0) : r.steps.find((s) => s.type === "start")?.arrival ?? null,
        // Zonder terugrit is de rit klaar na de laatste levering.
        endS: !last ? null : last.type === "job" ? begin(last) + (last.service ?? 0) : last.arrival,
      };
    });
    const unassignedIdx = (data.unassigned ?? []).map((u) => u.id - 1);
    return { routes, unassignedIdx, summary: data.summary ?? null };
  }

  return { health, solve };
}
