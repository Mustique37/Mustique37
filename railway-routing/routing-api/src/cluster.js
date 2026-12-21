// Geografische clustering om grote opdrachten op te splitsen.
// Gebalanceerde k-means: compacte gebieden met een maximale grootte per cluster.
// Deterministisch dankzij een vaste seed, zodat dezelfde input dezelfde clusters geeft.

const EARTH_KM_PER_DEG_LAT = 111.32;

export function projectPoints(points, ref) {
  const kx = EARTH_KM_PER_DEG_LAT * Math.cos((ref.lat * Math.PI) / 180);
  return points.map((p) => ({ x: (p.lng - ref.lng) * kx, y: (p.lat - ref.lat) * EARTH_KM_PER_DEG_LAT }));
}

export function haversineKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function kmeansPlusPlus(xy, k, rand) {
  const centroids = [xy[Math.floor(rand() * xy.length)]];
  const d = xy.map((p) => dist2(p, centroids[0]));
  while (centroids.length < k) {
    const total = d.reduce((s, v) => s + v, 0);
    let r = rand() * total;
    let idx = 0;
    for (; idx < d.length - 1; idx++) {
      r -= d[idx];
      if (r <= 0) break;
    }
    centroids.push(xy[idx]);
    for (let i = 0; i < xy.length; i++) d[i] = Math.min(d[i], dist2(xy[i], xy[idx]));
  }
  return centroids.map((c) => ({ x: c.x, y: c.y }));
}

// Wijs punten toe aan het dichtste centrum met nog ruimte.
// Punten met de grootste "spijt" (verschil tussen beste en tweede keuze) gaan eerst.
function capacitatedAssign(xy, centroids, capacity) {
  const k = centroids.length;
  const order = xy.map((p, i) => {
    const ds = centroids.map((c, j) => ({ j, d: dist2(p, c) })).sort((a, b) => a.d - b.d);
    const regret = k > 1 ? ds[1].d - ds[0].d : 0;
    return { i, ds, regret };
  });
  order.sort((a, b) => b.regret - a.regret || a.i - b.i);
  const load = new Array(k).fill(0);
  const assignment = new Array(xy.length).fill(-1);
  for (const { i, ds } of order) {
    const choice = ds.find(({ j }) => load[j] < capacity) ?? ds[0];
    assignment[i] = choice.j;
    load[choice.j] += 1;
  }
  return assignment;
}

/**
 * Verdeel punten in k compacte clusters van maximaal maxSize punten.
 * @returns {number[]} clusterindex per punt
 */
export function balancedKMeans(points, k, { maxSize = Infinity, iterations = 30, seed = 42 } = {}) {
  if (k <= 1 || points.length <= 1) return points.map(() => 0);
  const ref = {
    lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
    lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
  };
  const xy = projectPoints(points, ref);
  const rand = mulberry32(seed);
  let centroids = kmeansPlusPlus(xy, k, rand);
  const capacity = Math.min(maxSize, Math.ceil((points.length / k) * 1.1));
  let assignment = capacitatedAssign(xy, centroids, Math.max(capacity, Math.ceil(points.length / k)));
  for (let it = 0; it < iterations; it++) {
    const sums = centroids.map(() => ({ x: 0, y: 0, n: 0 }));
    assignment.forEach((c, i) => {
      sums[c].x += xy[i].x;
      sums[c].y += xy[i].y;
      sums[c].n += 1;
    });
    centroids = sums.map((s, j) => (s.n ? { x: s.x / s.n, y: s.y / s.n } : centroids[j]));
    const next = capacitatedAssign(xy, centroids, Math.max(capacity, Math.ceil(points.length / k)));
    const changed = next.some((c, i) => c !== assignment[i]);
    assignment = next;
    if (!changed) break;
  }
  return assignment;
}

/**
 * Verdeel voertuigen over clusters volgens de geschatte werkbelasting.
 * Iedere cluster krijgt minstens één voertuig; de som is exact gelijk aan vehicleCount.
 */
export function apportionVehicles(weights, vehicleCount) {
  const k = weights.length;
  if (vehicleCount < k) throw new Error("Minder voertuigen dan clusters");
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  const spare = vehicleCount - k;
  const exact = weights.map((w) => (w / total) * spare);
  const result = exact.map((e) => 1 + Math.floor(e));
  let remaining = vehicleCount - result.reduce((s, v) => s + v, 0);
  const byRemainder = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let n = 0; remaining > 0; n = (n + 1) % k, remaining--) result[byRemainder[n].i] += 1;
  return result;
}

/**
 * Splits een genormaliseerde opdracht in deelproblemen.
 * Kleine opdrachten blijven één geheel.
 */
export function planClusters(request, { averageSpeedKmh = 45 } = {}) {
  const { stops, vehicles, depot, options } = request;
  if (options.strategy === "regions") {
    // Eén regio per chauffeur, ongeveer even veel stops per regio.
    const k = Math.max(1, Math.min(vehicles.length, stops.length));
    if (k === 1) return [{ index: 0, stopIdx: stops.map((_, i) => i), vehicleIdx: [0] }];
    const assignment = balancedKMeans(stops, k, { maxSize: Math.ceil((stops.length / k) * 1.05) });
    const groups = Array.from({ length: k }, () => []);
    assignment.forEach((c, i) => groups[c].push(i));
    return groups.filter((g) => g.length > 0).map((stopIdx, index) => ({ index, stopIdx, vehicleIdx: [index] }));
  }
  const maxStops = options.clusterMaxStops;
  if (options.strategy === "groups") {
    // Elke groep apart, bijvoorbeeld per provincie. Een grote groep wordt verder in zones gesplitst.
    const byGroup = new Map();
    stops.forEach((s, i) => {
      const g = s.group ?? "overig";
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(i);
    });
    const parts = [];
    for (const idx of byGroup.values()) {
      const kg = Math.ceil(idx.length / maxStops);
      if (kg <= 1) {
        parts.push(idx);
        continue;
      }
      const sub = balancedKMeans(idx.map((i) => stops[i]), kg, { maxSize: Math.max(maxStops, Math.ceil(idx.length / kg)) });
      const groups = Array.from({ length: kg }, () => []);
      sub.forEach((c, j) => groups[c].push(idx[j]));
      parts.push(...groups.filter((g) => g.length > 0));
    }
    if (parts.length > vehicles.length) {
      const err = new Error(`Er zijn ${parts.length} groepen en maar ${vehicles.length} wagens: minstens één wagen per groep is nodig`);
      err.code = "too_few_vehicles";
      throw err;
    }
    return assignVehicles(parts, stops, vehicles, depot, averageSpeedKmh);
  }
  let k = Math.ceil(stops.length / maxStops);
  k = Math.max(1, Math.min(k, vehicles.length));
  if (k === 1) {
    return [{ index: 0, stopIdx: stops.map((_, i) => i), vehicleIdx: vehicles.map((_, i) => i) }];
  }
  const assignment = balancedKMeans(stops, k, { maxSize: Math.max(maxStops, Math.ceil(stops.length / k)) });
  const groups = Array.from({ length: k }, () => []);
  assignment.forEach((c, i) => groups[c].push(i));
  const nonEmpty = groups.filter((g) => g.length > 0);
  return assignVehicles(nonEmpty, stops, vehicles, depot, averageSpeedKmh);
}

function assignVehicles(nonEmpty, stops, vehicles, depot, averageSpeedKmh) {
  // Werkbelasting: stoptijd plus geschatte rijtijd tussen stops en van/naar het depot.
  const metersPerSecond = (averageSpeedKmh * 1000) / 3600;
  const weights = nonEmpty.map((idx) => {
    const service = idx.reduce((s, i) => s + stops[i].serviceS, 0);
    const center = {
      lat: idx.reduce((s, i) => s + stops[i].lat, 0) / idx.length,
      lng: idx.reduce((s, i) => s + stops[i].lng, 0) / idx.length,
    };
    const spreadKm = idx.reduce((s, i) => s + haversineKm(center, stops[i]), 0) / idx.length;
    const betweenStops = (idx.length * Math.max(0.3, spreadKm * 0.35) * 1000) / metersPerSecond;
    const depotLeg = (2 * haversineKm(depot, center) * 1000) / metersPerSecond;
    return service + betweenStops + depotLeg * Math.max(1, idx.length / 100);
  });
  const counts = apportionVehicles(weights, vehicles.length);
  let next = 0;
  return nonEmpty.map((stopIdx, index) => {
    const vehicleIdx = vehicles.slice(next, next + counts[index]).map((_, j) => next + j);
    next += counts[index];
    return { index, stopIdx, vehicleIdx };
  });
}
