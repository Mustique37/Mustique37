import { requestJson, UpstreamError } from "./http.js";

// Client voor OSRM: gezondheid en echte wegafstanden over het wegennet.
export function createOsrmClient(config) {
  const base = `${config.osrmUrl}`;
  const profile = config.osrmProfile;
  const fmt = (p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
  // Een paar zonder route mag nooit 0 worden, anders lijkt het gratis. Zo blijft het onbereikbaar binnen elk venster.
  const UNREACHABLE_S = 10 * 86_400;
  const UNREACHABLE_M = 10_000_000;

  async function health() {
    const started = Date.now();
    try {
      const { status, data } = await requestJson(
        "osrm",
        `${base}/nearest/v1/${profile}/${fmt(config.statusProbe)}?number=1`,
        { timeoutMs: 10_000, retries: 0 },
      );
      const ok = status === 200 && data?.code === "Ok";
      return {
        ok,
        latencyMs: Date.now() - started,
        dataVersion: typeof data?.data_version === "string" ? data.data_version : null,
        error: ok ? null : `OSRM antwoordde met ${data?.code ?? `HTTP ${status}`}`,
      };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, dataVersion: null, error: err.message };
    }
  }

  /**
   * Route langs de punten in deze volgorde. Lange routes worden in delen berekend,
   * met behoud van de volgorde; het overlappende punt telt maar één keer.
   */
  async function route(points, { includeGeometry = false, signal } = {}) {
    const chunk = Math.max(2, config.osrmMaxRoutePoints);
    const legs = [];
    const geometry = [];
    for (let startIdx = 0; startIdx < points.length - 1; startIdx += chunk - 1) {
      const part = points.slice(startIdx, startIdx + chunk);
      if (part.length < 2) break;
      // Vereenvoudigde weglijn: genoeg om op de kaart te tekenen, veel kleiner dan "full".
      const overview = includeGeometry ? "simplified&geometries=geojson" : "false";
      const url = `${base}/route/v1/${profile}/${part.map(fmt).join(";")}?overview=${overview}&steps=false&continue_straight=false`;
      const { status, data } = await requestJson("osrm", url, { timeoutMs: config.osrmTimeoutMs, retries: 2, signal });
      if (status !== 200 || data?.code !== "Ok" || !data.routes?.length) {
        throw new UpstreamError("osrm", `OSRM kon geen route berekenen: ${data?.code ?? `HTTP ${status}`}`, {
          status,
          code: "routing_failed",
        });
      }
      const r = data.routes[0];
      for (const leg of r.legs) legs.push({ distanceM: leg.distance, durationS: leg.duration });
      if (includeGeometry && r.geometry?.coordinates) {
        const coords = r.geometry.coordinates;
        geometry.push(...(geometry.length ? coords.slice(1) : coords));
      }
    }
    const distanceM = legs.reduce((s, l) => s + l.distanceM, 0);
    const durationS = legs.reduce((s, l) => s + l.durationS, 0);
    return { distanceM, durationS, legs, geometry: includeGeometry ? geometry : null };
  }

  /** Rijtijden en afstanden tussen alle punten, afgerond op hele seconden en meters. */
  async function table(points, { signal } = {}) {
    const url = `${base}/table/v1/${profile}/${points.map(fmt).join(";")}?annotations=duration,distance`;
    const { status, data } = await requestJson("osrm", url, { timeoutMs: config.osrmTimeoutMs, retries: 2, signal });
    if (status !== 200 || data?.code !== "Ok") {
      throw new UpstreamError("osrm", `OSRM kon geen afstandstabel berekenen: ${data?.code ?? `HTTP ${status}`}`, {
        status,
        code: "routing_failed",
      });
    }
    const round = (m, far) => m.map((row) => row.map((v) => Math.round(v ?? far)));
    return { durations: round(data.durations, UNREACHABLE_S), distances: round(data.distances, UNREACHABLE_M) };
  }

  /** Rijtijden en afstanden van één vertrekpunt naar elk punt, in delen van hoogstens 2.000 punten per aanvraag. */
  async function fromOne(origin, points, { signal } = {}) {
    const durations = [];
    const distances = [];
    for (let i = 0; i < points.length; i += 2000) {
      const part = points.slice(i, i + 2000);
      const url = `${base}/table/v1/${profile}/${[origin, ...part].map(fmt).join(";")}?sources=0&annotations=duration,distance`;
      const { status, data } = await requestJson("osrm", url, { timeoutMs: config.osrmTimeoutMs, retries: 2, signal });
      if (status !== 200 || data?.code !== "Ok") {
        throw new UpstreamError("osrm", `OSRM kon geen rijtijden vanaf het depot berekenen: ${data?.code ?? `HTTP ${status}`}`, {
          status,
          code: "routing_failed",
        });
      }
      durations.push(...data.durations[0].slice(1).map((v) => Math.round(v ?? UNREACHABLE_S)));
      distances.push(...data.distances[0].slice(1).map((v) => Math.round(v ?? UNREACHABLE_M)));
    }
    return { durations, distances };
  }

  return { health, route, table, fromOne };
}
