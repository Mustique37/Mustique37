import { parentPort, workerData } from "node:worker_threads";
import { Search } from "./search.js";

// Rekendraad: krijgt een (deel van een) oplossing, zoekt een tijdje verder en stuurt de stand en de beste terug.
const { problem, seed, params } = workerData;
const search = new Search(problem, seed, params);

parentPort.on("message", (task) => {
  problem.band = task.band;
  search.load(task.routes, { vehicles: task.vehicles, stops: task.stops });
  search.record();
  const before = search.iterations;
  search.run({ tA: task.tA, tB: task.tB, ms: task.ms, iterations: task.iterations });
  parentPort.postMessage({
    id: task.id,
    current: search.snapshot(),
    best: search.best,
    iterations: search.iterations - before,
  });
});
