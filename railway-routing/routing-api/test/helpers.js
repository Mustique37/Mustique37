import { loadConfig } from "../src/config.js";
import { makeRng } from "../src/search.js";

// Gedeelde hulp voor de tests van de zoekmotor: verzonnen stops en een nep-OSRM en nep-VROOM.
export const DEPOT = { lat: 51.05, lng: 3.72 };
export const baseConfig = (extra = {}) => loadConfig({ ROUTING_API_KEY: "test-sleutel-0123456789-abcdefghijklmnop", DATA_DIR: "", SEARCH_THREADS: "2", ...extra });
export const at = (h, m = 0) => h * 3600 + m * 60;
/** Wacht tot iets klopt, in plaats van een vaste tijd: zo hangt een test niet af van de snelheid van de machine. */
export async function until(check, ms = 10_000) {
  for (const end = Date.now() + ms; !(await check()); ) {
    if (Date.now() > end) throw new Error("te lang gewacht");
    await new Promise((r) => setTimeout(r, 5));
  }
}

// Verzonnen stops rond enkele kernen, deterministisch.
export function townStops(n, seed = 3) {
  const rng = makeRng(seed);
  const towns = Array.from({ length: 6 }, () => [50.6 + rng() * 0.6, 3.2 + rng() * 2]);
  return Array.from({ length: n }, (_, i) => {
    const [lat, lng] = towns[Math.floor(rng() * towns.length)];
    return { id: `s${i}`, lat: lat + (rng() - 0.5) * 0.12, lng: lng + (rng() - 0.5) * 0.18, parcels: 1 };
  });
}

/** Wegafstand en rijtijd uit de vogelvlucht, licht asymmetrisch zoals echte wegen. */
export const meters = (a, b) => Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 71_000) * (a.lat > b.lat ? 1.3 : 1.34);
export const seconds = (a, b) => meters(a, b) / 14 + (a === b ? 0 : 30);
export const fakeOsrm = {
  table: async (pts) => ({
    durations: pts.map((a) => pts.map((b) => Math.round(seconds(a, b)))),
    distances: pts.map((a) => pts.map((b) => Math.round(meters(a, b)))),
  }),
  fromOne: async (o, pts) => ({ durations: pts.map((p) => Math.round(seconds(o, p))), distances: pts.map((p) => Math.round(meters(o, p))) }),
  route: async (pts) => {
    const legs = pts.slice(1).map((p, i) => ({ distanceM: meters(pts[i], p), durationS: seconds(pts[i], p) }));
    return { legs, distanceM: legs.reduce((s, l) => s + l.distanceM, 0), durationS: legs.reduce((s, l) => s + l.durationS, 0), geometry: null };
  },
};
/** Nep-VROOM die de stops in volgorde van binnenkomst verdeelt: een slecht vertrekpunt. */
export const poorVroom = (calls = []) => ({
  solve: async ({ stops, vehicles, options, explorationLevel, matrix }) => {
    calls.push({ explorationLevel, timeLimitS: options.timeLimitS, tables: Boolean(matrix) });
    const routes = vehicles.map((_, v) => ({ vehicleIdx: v, stopIdx: stops.map((_, i) => i).filter((i) => i % vehicles.length === v) }));
    return { routes: routes.filter((r) => r.stopIdx.length).map((r) => ({ ...r, arrivals: r.stopIdx.map(() => 0), startS: 0, endS: 0 })), unassignedIdx: [] };
  },
});
