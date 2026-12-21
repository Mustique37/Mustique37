// Belastingstest tegen een draaiende routing-api met synthetische punten.
// Gebruik: node loadtest.mjs <basis-url> <api-sleutel> <stops> <wagens> <minLng,minLat,maxLng,maxLat> <depotLng,depotLat>
// Er worden geen echte klantgegevens gebruikt.

const [base, key, nStops = "300", nVehicles = "4", bbox = "3.80,50.55,4.90,51.15", depotArg = "4.3517,50.8466"] =
  process.argv.slice(2);
if (!base || !key) {
  console.error("Gebruik: node loadtest.mjs <basis-url> <api-sleutel> [stops] [wagens] [bbox] [depot]");
  process.exit(2);
}
const [minLng, minLat, maxLng, maxLat] = bbox.split(",").map(Number);
const [dLng, dLat] = depotArg.split(",").map(Number);

let seed = 12345;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const stops = Array.from({ length: Number(nStops) }, (_, i) => ({
  id: `synth-${i + 1}`,
  lat: minLat + rand() * (maxLat - minLat),
  lng: minLng + rand() * (maxLng - minLng),
  parcels: 1 + Math.floor(rand() * 2),
}));

const balance = process.env.BALANCE ? Number(process.env.BALANCE) : undefined;
const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
const body = {
  depot: { lat: dLat, lng: dLng },
  end: "depot",
  vehicles: { count: Number(nVehicles) },
  stops,
  options: {
    mode: "all_vehicles",
    shiftStart: "07:00",
    shiftEnd: "21:00",
    explorationLevel: 2,
    ...(balance === undefined ? {} : { balanceTolerance: balance }),
  },
};

const t0 = Date.now();
const res = await fetch(`${base}/v1/optimize`, { method: "POST", headers, body: JSON.stringify(body) });
const created = await res.json();
if (res.status !== 202 && res.status !== 200) {
  console.error("Indienen mislukt", res.status, JSON.stringify(created));
  process.exit(1);
}
let job = created;
let lastPhase = "";
while (job.status === "queued" || job.status === "running") {
  await new Promise((r) => setTimeout(r, 1000));
  job = await (await fetch(`${base}/v1/jobs/${created.jobId}`, { headers })).json();
  const p = `${job.progress?.phase} ${job.progress?.percent}%`;
  if (p !== lastPhase) {
    console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s  ${p}  ${job.progress?.message ?? ""}`);
    lastPhase = p;
  }
}
const seconds = ((Date.now() - t0) / 1000).toFixed(1);
if (job.status !== "done") {
  console.error(`Opdracht ${job.status} na ${seconds} s:`, JSON.stringify(job.error));
  process.exit(1);
}
const r = job.result;
const ids = r.routes.flatMap((x) => x.stops.map((s) => s.id));
const unique = new Set([...ids, ...r.unassigned.map((u) => u.id)]);
const ok = unique.size === stops.length && ids.length + r.unassigned.length === stops.length;
const counts = r.routes.map((x) => x.stopCount);
const kms = r.routes.map((x) => Math.round(x.distanceM / 100) / 10);
const spread = (xs) => ({ min: Math.min(...xs), max: Math.max(...xs), avg: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 });
console.log(
  JSON.stringify(
    {
      stops: stops.length,
      vehicles: Number(nVehicles),
      seconds: Number(seconds),
      clusters: r.summary.clusters,
      routes: r.routes.length,
      assigned: r.summary.assigned,
      unassigned: r.summary.unassigned,
      totalKm: Math.round(r.summary.distanceM / 100) / 10,
      firstToLastKm: Math.round(r.summary.firstToLastM / 100) / 10,
      balanceTolerance: balance ?? "standaard",
      stopsPerRoute: spread(counts),
      kmPerRoute: spread(kms),
      latestEnd: r.summary.latestEndTime,
      accounting: ok ? "in orde" : "FOUT",
    },
    null,
    1,
  ),
);
process.exit(ok ? 0 : 1);
