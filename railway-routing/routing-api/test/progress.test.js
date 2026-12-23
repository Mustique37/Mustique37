import assert from "node:assert/strict";
import test from "node:test";
import { JobManager, publicJob } from "../src/jobs.js";
import { runOptimization } from "../src/optimizer.js";
import { createTimeline, progressNow } from "../src/progress.js";
import { normalizeOptimizeRequest } from "../src/validate.js";
import { baseConfig, DEPOT, fakeOsrm, poorVroom, townStops } from "./helpers.js";

/** Een berekening met een eigen klok, en de stand die de app op dat moment te zien krijgt. */
function clocked(steps) {
  let t = 1_000_000;
  let last = null;
  const line = createTimeline((p) => (last = p), () => t);
  // Tussen het maken en de eerste stap gaat altijd wat tijd voorbij: dat mag de balk niet vooruitzetten.
  t += 5;
  line.plan(steps);
  return { line, wait: (ms) => (t += ms), see: () => progressNow(last, t) };
}

test("het percentage is het deel van de rekentijd dat voorbij is, ook als een stap niets meldt", () => {
  const { line, wait, see } = clocked([["tabel", 50_000], ["start", 60_000], ["zoeken", 300_000], ["afstanden", 10_000]]);
  line.step("tabel", { message: "tabel" });
  assert.deepEqual(see(), { message: "tabel", percent: 0, remainingS: 420 });
  wait(42_000);
  assert.deepEqual(see(), { message: "tabel", percent: 10, remainingS: 378 });
  wait(8_000);
  line.step("start", { message: "start" });
  wait(60_000);
  line.step("zoeken", { message: "zoeken" });
  wait(100_000);
  const half = see();
  assert.ok(Math.abs(half.percent - 50) <= 1 && half.remainingS === 210, JSON.stringify(half));
  // Een andere tekst verandert niets aan de tijd.
  line.note({ message: "zoeken, nu 4.500 km" });
  assert.deepEqual(see(), { ...half, message: "zoeken, nu 4.500 km" });
  wait(200_000);
  line.step("afstanden", { message: "afstanden" });
  assert.ok(see().percent >= 96 && see().remainingS === 10, JSON.stringify(see()));
  line.done({ message: "klaar" });
  assert.deepEqual(see(), { message: "klaar", percent: 100, remainingS: 0 });
});

test("loopt een stap uit of komt er een stap bij, dan staat de balk nooit stil en gaat hij nooit achteruit", () => {
  const { line, wait, see } = clocked([["tabel", 10_000], ["zoeken", 30_000]]);
  line.step("tabel", {});
  const seen = [];
  for (let i = 0; i < 12; i++) {
    wait(10_000);
    seen.push(see().percent);
  }
  assert.ok(seen.every((p, i) => p <= 99 && (i === 0 || p > seen[i - 1])), seen.join(" "));
  line.step("zoeken", {});
  wait(20_000);
  const before = see().percent;
  line.step("volledig", {}, 600_000);
  assert.equal(see().percent, before, "een onverwachte lange stap zet de balk niet terug");
  assert.equal(see().remainingS, 600);
  wait(550_000);
  assert.ok(see().percent > before);
});

test("een stap die vroeger klaar is, geeft geen sprong: de balk loopt daarna sneller", () => {
  const { line, wait, see } = clocked([["tabel", 50_000], ["start", 60_000], ["zoeken", 100_000]]);
  line.step("tabel", {});
  wait(21_000);
  assert.deepEqual(see(), { percent: 10, remainingS: 189 });
  line.step("zoeken", {});
  assert.deepEqual(see(), { percent: 10, remainingS: 100 });
  wait(50_000);
  assert.deepEqual(see(), { percent: 55, remainingS: 50 });
});

test("stappen die toch niet komen, tellen niet mee voor de tijd die nog rest", () => {
  const { line, wait, see } = clocked([["tabel", 50_000], ["start", 60_000], ["zoeken", 300_000], ["afstanden", 10_000]]);
  line.step("tabel", {});
  wait(1_000);
  const { percent } = see();
  line.skip("start", "zoeken");
  line.step("volledig", {}, 90_000);
  assert.deepEqual(see(), { percent, remainingS: 100 });
});

test("een echte berekening telt af, en de stand van een opdracht loopt door tussen twee meldingen", async () => {
  const config = baseConfig();
  const request = normalizeOptimizeRequest({ depot: DEPOT, end: "last_stop", vehicles: { count: 4 }, stops: townStops(80, 7), options: { defaultServiceS: 300, searchTimeS: 2 } }, config);
  const seen = [];
  await runOptimization(request, { vroom: poorVroom(), osrm: fakeOsrm, config, onProgress: (p) => seen.push(progressNow(p)) });
  assert.equal(seen[0].percent, 0);
  assert.ok(seen.find((p) => /Afstanden tussen/.test(p.message)).percent <= 5, "zones maken telt nauwelijks mee");
  assert.ok(seen.every((p, i) => i === 0 || p.percent >= seen[i - 1].percent), seen.map((p) => p.percent).join(" "));
  assert.ok(seen.every((p) => Number.isInteger(p.percent) && Number.isInteger(p.remainingS) && p.remainingS >= 0 && !p.clock));
  assert.deepEqual(seen.at(-1), { phase: "klaar", message: "Planning klaar", percent: 100, remainingS: 0 });
  // Halverwege de zoektijd staat de balk ongeveer halverwege: het grootste deel van de tijd zit in die stap.
  const search = seen.filter((p) => /verbeteren/.test(p.message));
  const middle = search[Math.floor(search.length / 2)].percent;
  assert.ok(middle > 25 && middle < 75, `halverwege: ${middle}`);

  let finish;
  const jobs = new JobManager({
    maxConcurrent: 1,
    ttlMs: 60_000,
    dataDir: null,
    runner: (_, { onProgress, signal }) => {
      const line = createTimeline(onProgress);
      line.plan([["zoeken", 400]]);
      line.step("zoeken", { phase: "optimalisatie", message: "bezig" });
      return new Promise((resolve, reject) => {
        finish = resolve;
        signal.addEventListener("abort", () => reject(Object.assign(new Error("geannuleerd"), { code: "cancelled" })));
      });
    },
  });
  const { job } = jobs.submit(request);
  await new Promise((r) => setTimeout(r, 40));
  const first = publicJob(job).progress;
  await new Promise((r) => setTimeout(r, 150));
  const second = publicJob(job).progress;
  assert.ok(second.percent > first.percent + 15, `${first.percent} en ${second.percent}`);
  assert.ok(!("clock" in second), "de interne tijden gaan niet mee naar buiten");
  // Na annuleren blijft de stand staan.
  jobs.cancel(job.id);
  await new Promise((r) => setTimeout(r, 20));
  const stopped = publicJob(job).progress;
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(publicJob(job).progress, stopped);
  assert.equal(job.status, "cancelled");
  finish?.();
});
