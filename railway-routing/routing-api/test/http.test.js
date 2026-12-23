import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { requestJson } from "../src/http.js";

test("HTTP: herhaalt na een serverfout, stopt bij annuleren, en meldt een time-out", async () => {
  let hits = 0;
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      hits++;
      if (req.url === "/fout" && hits === 1) return res.writeHead(503).end("{}");
      if (req.url === "/traag") return;
      res.writeHead(req.url === "/weiger" ? 400 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify({ method: req.method, body: body ? JSON.parse(body) : null, type: req.headers["content-type"] ?? null }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const ok = await requestJson("vroom", `${url}/fout`, { method: "POST", body: { naam: "é" }, retries: 1 });
    assert.equal(hits, 2);
    assert.deepEqual(ok, { status: 200, data: { method: "POST", body: { naam: "é" }, type: "application/json" } });
    assert.equal((await requestJson("osrm", `${url}/weiger`)).status, 400, "een 4xx wordt niet herhaald");
    assert.equal(hits, 3);
    hits = 0;
    await assert.rejects(requestJson("vroom", `${url}/traag`, { timeoutMs: 100, retries: 2, retryTimeout: false }), (e) => e.code === "upstream_timeout" && e.retryable);
    assert.equal(hits, 1, "na een time-out niet opnieuw als de andere kant nog kan rekenen");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    await assert.rejects(requestJson("vroom", `${url}/traag`, { signal: stop.signal }), (e) => e.code === "cancelled");
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
  await assert.rejects(requestJson("vroom", url, { retries: 0 }), (e) => e.code === "upstream_unreachable");
});
