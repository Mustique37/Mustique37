// Controle en normalisatie van een optimalisatieopdracht.
// Gooit een ValidationError met een begrijpelijke Nederlandse melding.

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.code = "invalid_request";
  }
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
// 1 = de rit van het vertrekpunt naar de eerste stop weegt volledig mee, zoals de brandstof die ze kost.
export const DEFAULT_DEPOT_KM_WEIGHT = 1;
// Een levering duurt in de praktijk ongeveer 5 minuten: parkeren, aanbellen, wachten en een foto nemen.
export const DEFAULT_BALANCE_SERVICE_S = 300;

function toSeconds(hhmm, field) {
  if (typeof hhmm !== "string" || !TIME_RE.test(hhmm)) {
    throw new ValidationError(`${field} moet de vorm UU:MM hebben`);
  }
  const [h, m] = hhmm.split(":").map(Number);
  return h * 3600 + m * 60;
}

function checkPoint(point, field, bounds) {
  if (!point || typeof point !== "object") throw new ValidationError(`${field} ontbreekt`);
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new ValidationError(`${field} heeft geen geldige coördinaten`);
  }
  if (lng < bounds.minLng || lng > bounds.maxLng || lat < bounds.minLat || lat > bounds.maxLat) {
    throw new ValidationError(`${field} ligt buiten het toegelaten gebied`);
  }
  return { lat, lng };
}

function intInRange(value, field, min, max, fallback) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(`${field} moet een geheel getal tussen ${min} en ${max} zijn`);
  }
  return n;
}

export function normalizeOptimizeRequest(body, config) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("De opdracht moet een JSON-object zijn");
  }
  const { bounds } = config;
  const depot = checkPoint(body.depot, "depot", bounds);

  const end = body.end ?? "depot";
  if (end !== "depot" && end !== "last_stop") {
    throw new ValidationError('end moet "depot" of "last_stop" zijn');
  }

  const options = body.options && typeof body.options === "object" ? body.options : {};
  const mode = options.mode ?? "all_vehicles";
  if (mode !== "all_vehicles" && mode !== "max_vehicles") {
    throw new ValidationError('options.mode moet "all_vehicles" of "max_vehicles" zijn');
  }
  const shiftStart = toSeconds(options.shiftStart ?? "08:00", "options.shiftStart");
  const shiftEnd = toSeconds(options.shiftEnd ?? "21:00", "options.shiftEnd");
  if (shiftEnd <= shiftStart) throw new ValidationError("options.shiftEnd moet na options.shiftStart liggen");
  // Maximale effectieve rijtijd per wagen. De totale routeduur wordt begrensd door shiftStart en shiftEnd.
  const maxDrivingTimeS = intInRange(options.maxDrivingTimeS, "options.maxDrivingTimeS", 600, 86_400, null);
  // Maximale afstand per wagen in km over de wegen van OSRM, bijvoorbeeld 500.
  const maxDistanceKm = intInRange(options.maxDistanceKm, "options.maxDistanceKm", 1, 2000, null);
  const explorationLevel = intInRange(options.explorationLevel, "options.explorationLevel", 0, 5, config.defaultExploration);
  const timeLimitS = intInRange(options.timeLimitS, "options.timeLimitS", 1, 3600, null);
  const clusterMaxStops = intInRange(options.clusterMaxStops, "options.clusterMaxStops", 50, 5000, config.clusterMaxStops);
  const defaultServiceS = intInRange(options.defaultServiceS, "options.defaultServiceS", 0, 7200, config.defaultServiceS);
  const extraParcelS = intInRange(options.extraParcelS, "options.extraParcelS", 0, 3600, 20);
  // Gewenste speling op de gemiddelde werktijd per rit (rijden en leveren). null = geen balans.
  const balanceTolerance =
    options.balanceTolerance === undefined ? 0.1 : options.balanceTolerance === null ? null : Number(options.balanceTolerance);
  if (balanceTolerance !== null && (!Number.isFinite(balanceTolerance) || balanceTolerance < 0 || balanceTolerance > 2)) {
    throw new ValidationError("options.balanceTolerance moet tussen 0 en 2 liggen, of null zijn");
  }
  // Voor de verdeling telt elke stop minstens zoveel seconden, ook als de stoptijd korter of 0 is.
  const balanceServiceS = intInRange(options.balanceServiceS, "options.balanceServiceS", 0, 3600, DEFAULT_BALANCE_SERVICE_S);
  // Zoektijd van de eigen zoekmotor voor de hele opdracht. 0 = alleen VROOM, niet meegegeven = volgens explorationLevel.
  const searchTimeS = intInRange(options.searchTimeS, "options.searchTimeS", 0, 600, null);
  const vehicleCapacity = intInRange(options.vehicleCapacity, "options.vehicleCapacity", 1, 100_000, null);
  // Harde grens op het aantal stops per route, bovenop de balans.
  const maxStopsPerRoute = intInRange(options.maxStopsPerRoute, "options.maxStopsPerRoute", 1, 5000, null);
  // Grens op de km van de eerste tot de laatste stop; de rit van en naar het vertrekpunt telt niet mee voor deze grens.
  const maxFirstToLastKm = intInRange(options.maxFirstToLastKm, "options.maxFirstToLastKm", 1, 2000, null);
  // "global": alle stops samen optimaliseren. "regions": eerst één regio per chauffeur, daarna de beste rit per regio.
  // "groups": routes blijven binnen de groep van elke stop, bijvoorbeeld de provincie.
  const strategy = options.strategy ?? "global";
  if (!["global", "regions", "groups"].includes(strategy)) {
    throw new ValidationError('options.strategy moet "global", "regions" of "groups" zijn');
  }
  const includeGeometry = options.includeGeometry === true;
  // Kost: "time" = zo weinig mogelijk uren, "distance" = zo weinig mogelijk km en dus brandstof.
  const costMode = options.costMode ?? "time";
  if (costMode !== "time" && costMode !== "distance") {
    throw new ValidationError('options.costMode moet "time" of "distance" zijn');
  }
  // false: de km van het vertrekpunt naar de eerste stop en van de laatste stop terug tellen niet mee
  // voor de kost en voor maxDistanceKm. De rijtijd telt altijd mee in het werkvenster.
  if (options.countDepotKm !== undefined && typeof options.countDepotKm !== "boolean") {
    throw new ValidationError("options.countDepotKm moet true of false zijn");
  }
  const countDepotKm = options.countDepotKm !== false;
  // Gewicht (0 tot 1) van de km van en naar het vertrekpunt in de volgorde en de verdeling, wanneer die km niet
  // meetellen (countDepotKm false). 0 = de volgorde houdt er geen rekening mee. De km-grenzen blijven ze niet tellen.
  let depotKmWeight = DEFAULT_DEPOT_KM_WEIGHT;
  if (options.depotKmWeight !== undefined && options.depotKmWeight !== null) {
    depotKmWeight = Number(options.depotKmWeight);
    if (typeof options.depotKmWeight !== "number" || !Number.isFinite(depotKmWeight) || depotKmWeight < 0 || depotKmWeight > 1) {
      throw new ValidationError("options.depotKmWeight moet een getal tussen 0 en 1 zijn");
    }
  }
  // Vroege start voor verre ritten, bv. [{ start: "05:00", minDriveMinutes: 120 }, { start: "06:00", minDriveMinutes: 60 }]:
  // een rit waarvan de eerste stop minstens zoveel minuten rijden van het depot ligt, mag vanaf dat uur vertrekken.
  // Andere ritten vertrekken op shiftStart.
  let earlyStart = [];
  if (options.earlyStart !== undefined && options.earlyStart !== null) {
    if (!Array.isArray(options.earlyStart) || options.earlyStart.length > 4) {
      throw new ValidationError("options.earlyStart moet een lijst van hoogstens 4 regels zijn");
    }
    earlyStart = options.earlyStart
      .map((r, i) => {
        const startS = toSeconds(r?.start, `options.earlyStart[${i}].start`);
        if (startS >= shiftStart) {
          throw new ValidationError(`options.earlyStart[${i}].start moet voor options.shiftStart liggen`);
        }
        const minutes = intInRange(r?.minDriveMinutes, `options.earlyStart[${i}].minDriveMinutes`, 1, 600, null);
        if (minutes === null) throw new ValidationError(`options.earlyStart[${i}].minDriveMinutes ontbreekt`);
        return { startS, minDriveS: minutes * 60 };
      })
      .sort((a, b) => b.minDriveS - a.minDriveS);
  }
  // Hoogstens zoveel seconden per rit, gemeten vanaf het echte vertrek in het depot.
  const maxRouteDurationS = intInRange(options.maxRouteDurationS, "options.maxRouteDurationS", 1800, 86_400, null);
  // Geen levering voor dit uur. Standaard shiftStart zodra earlyStart gebruikt wordt.
  const firstDeliveryS =
    options.firstDeliveryAt !== undefined && options.firstDeliveryAt !== null
      ? toSeconds(options.firstDeliveryAt, "options.firstDeliveryAt")
      : earlyStart.length
        ? shiftStart
        : null;

  // Voertuigen: een aantal, of een lijst met eigen instellingen.
  let vehicles;
  if (Array.isArray(body.vehicles)) {
    if (body.vehicles.length < 1 || body.vehicles.length > config.maxVehicles) {
      throw new ValidationError(`Er moeten tussen 1 en ${config.maxVehicles} voertuigen zijn`);
    }
    const seen = new Set();
    vehicles = body.vehicles.map((v, i) => {
      const id = String(v?.id ?? `route-${String(i + 1).padStart(2, "0")}`).slice(0, 100);
      if (seen.has(id)) throw new ValidationError(`Voertuig-id ${id} komt dubbel voor`);
      seen.add(id);
      return {
        id,
        start: v?.start ? checkPoint(v.start, `vehicles[${i}].start`, bounds) : depot,
        shiftStart: v?.shiftStart ? toSeconds(v.shiftStart, `vehicles[${i}].shiftStart`) : shiftStart,
        shiftEnd: v?.shiftEnd ? toSeconds(v.shiftEnd, `vehicles[${i}].shiftEnd`) : shiftEnd,
        capacity: intInRange(v?.capacity, `vehicles[${i}].capacity`, 1, 100_000, vehicleCapacity),
      };
    });
  } else {
    const count = intInRange(body.vehicles?.count, "vehicles.count", 1, config.maxVehicles, null);
    if (count === null) throw new ValidationError("vehicles.count of een lijst vehicles is verplicht");
    vehicles = Array.from({ length: count }, (_, i) => ({
      id: `route-${String(i + 1).padStart(2, "0")}`,
      start: depot,
      shiftStart,
      shiftEnd,
      capacity: vehicleCapacity,
    }));
  }

  // De startregels rekenen vanaf één vertrekuur en één vertrekpunt. Anders kon een wagen voor zijn eigen uur vertrekken.
  const [first] = vehicles;
  if (earlyStart.length && vehicles.some((v) => v.shiftStart !== first.shiftStart || v.start.lat !== first.start.lat || v.start.lng !== first.start.lng)) {
    throw new ValidationError("options.earlyStart werkt alleen als alle vehicles op hetzelfde uur en vanaf hetzelfde punt vertrekken");
  }

  // Stops.
  if (!Array.isArray(body.stops) || body.stops.length < 1) {
    throw new ValidationError("stops moet minstens één stop bevatten");
  }
  if (body.stops.length > config.maxStops) {
    throw new ValidationError(`Maximaal ${config.maxStops} stops per opdracht`);
  }
  const ids = new Set();
  const stops = body.stops.map((s, i) => {
    const id = s?.id;
    if (typeof id !== "string" || id.length < 1 || id.length > 100) {
      throw new ValidationError(`stops[${i}].id moet een tekst van 1 tot 100 tekens zijn`);
    }
    if (ids.has(id)) throw new ValidationError(`Stop-id op positie ${i} komt dubbel voor`);
    ids.add(id);
    const point = checkPoint(s, `stops[${i}]`, bounds);
    const parcels = intInRange(s.parcels, `stops[${i}].parcels`, 1, 10_000, 1);
    const serviceS = intInRange(
      s.serviceS,
      `stops[${i}].serviceS`,
      0,
      7200,
      defaultServiceS + Math.max(0, parcels - 1) * extraParcelS,
    );
    let timeWindow = null;
    if (s.timeWindow) {
      const start = toSeconds(s.timeWindow.start, `stops[${i}].timeWindow.start`);
      const endS = toSeconds(s.timeWindow.end, `stops[${i}].timeWindow.end`);
      if (endS <= start) throw new ValidationError(`stops[${i}].timeWindow is ongeldig`);
      timeWindow = [start, endS];
    }
    let group = null;
    if (s.group !== undefined && s.group !== null) {
      if (typeof s.group !== "string" || s.group.length < 1 || s.group.length > 60) {
        throw new ValidationError(`stops[${i}].group moet een tekst van 1 tot 60 tekens zijn`);
      }
      group = s.group;
    }
    return { id, lat: point.lat, lng: point.lng, parcels, serviceS, timeWindow, group };
  });

  return {
    depot,
    end,
    vehicles,
    stops,
    options: {
      mode,
      shiftStart,
      shiftEnd,
      maxDrivingTimeS,
      maxDistanceKm,
      explorationLevel,
      timeLimitS,
      clusterMaxStops,
      balanceTolerance,
      balanceServiceS,
      searchTimeS,
      maxStopsPerRoute,
      maxFirstToLastKm,
      strategy,
      includeGeometry,
      costMode,
      countDepotKm,
      depotKmWeight,
      earlyStart,
      firstDeliveryS,
      maxRouteDurationS,
    },
  };
}

// Elke bocht van honderden stops kan honderdduizenden punten zijn. Meer dan dit heeft één kaart nooit nodig.
const MAX_FULL_POINTS = 500;

export function normalizeRouteRequest(body, config) {
  if (!body || typeof body !== "object" || !Array.isArray(body.points)) {
    throw new ValidationError("points moet een lijst met punten zijn");
  }
  if (body.points.length < 2 || body.points.length > config.osrmMaxRoutePoints) {
    throw new ValidationError(`Een route heeft 2 tot ${config.osrmMaxRoutePoints} punten`);
  }
  const points = body.points.map((p, i) => checkPoint(p, `points[${i}]`, config.bounds));
  const detail = body.geometryDetail ?? "simplified";
  if (detail !== "simplified" && detail !== "full") throw new ValidationError('geometryDetail moet "simplified" of "full" zijn');
  if (detail === "full" && points.length > MAX_FULL_POINTS) {
    throw new ValidationError(`Met geometryDetail "full" heeft een route hoogstens ${MAX_FULL_POINTS} punten`);
  }
  return { points, includeGeometry: body.includeGeometry === true, fullGeometry: detail === "full" };
}
