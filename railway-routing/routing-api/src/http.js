import http from "node:http";
import https from "node:https";

// Kleine HTTP-hulp voor de interne diensten, met time-out, annulering en herhaalpogingen.

export class UpstreamError extends Error {
  constructor(service, message, { status = null, retryable = false, code = "upstream_error" } = {}) {
    super(message);
    this.name = "UpstreamError";
    this.service = service;
    this.status = status;
    this.retryable = retryable;
    this.code = code;
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("geannuleerd"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new Error("geannuleerd"));
      },
      { once: true },
    );
  });

/**
 * Eén aanvraag. Bewust zonder fetch: die breekt af als het antwoord na 300 seconden nog niet begonnen is, terwijl een
 * grote berekening langer mag duren. Hier telt alleen de time-out van de aanroeper.
 */
function send(url, { method, body, signal }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = (target.protocol === "https:" ? https : http).request(
      target,
      {
        method,
        signal,
        // Elke aanvraag een eigen verbinding: een oude open verbinding kan intussen gesloten zijn.
        agent: false,
        headers: payload ? { "content-type": "application/json", "content-length": payload.length } : {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    // Tijdens een lange berekening komt er niets over de lijn; zo blijft de verbinding toch open.
    req.on("socket", (socket) => socket.setKeepAlive(true, 30_000));
    req.on("error", reject);
    req.end(payload ?? undefined);
  });
}

/**
 * Doe een JSON-aanvraag. Herhaalt bij netwerkfouten en 5xx, niet bij 4xx. retryTimeout false: na een time-out niet
 * opnieuw proberen, omdat de andere kant dan nog aan de eerste aanvraag kan rekenen.
 */
export async function requestJson(
  service,
  url,
  { method = "GET", body, timeoutMs = 30_000, retries = 2, retryTimeout = true, signal } = {},
) {
  let attempt = 0;
  for (;;) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const { status, text } = await send(url, { method, body, signal: combined });
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (status >= 500) {
        throw new UpstreamError(service, `${service} gaf HTTP ${status}`, { status, retryable: true });
      }
      return { status, data };
    } catch (err) {
      if (signal?.aborted) throw new UpstreamError(service, "Opdracht geannuleerd", { code: "cancelled" });
      const isTimeout = timeout.aborted;
      // Netwerkfouten van Node hebben een code, zoals ECONNREFUSED of ECONNRESET.
      const network = !(err instanceof UpstreamError) && typeof err?.code === "string";
      const retryable = isTimeout ? retryTimeout : network || (err instanceof UpstreamError && err.retryable);
      if (!retryable || attempt >= retries) {
        if (err instanceof UpstreamError) throw err;
        throw new UpstreamError(
          service,
          isTimeout ? `${service} antwoordde niet binnen ${Math.round(timeoutMs / 1000)} s` : `${service} is niet bereikbaar`,
          { retryable: true, code: isTimeout ? "upstream_timeout" : "upstream_unreachable" },
        );
      }
      attempt += 1;
      await sleep(500 * 2 ** attempt, signal);
    }
  }
}
