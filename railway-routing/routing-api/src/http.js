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
 * Doe een JSON-aanvraag. Herhaalt bij netwerkfouten en 5xx, niet bij 4xx.
 */
export async function requestJson(service, url, { method = "GET", body, timeoutMs = 30_000, retries = 2, signal } = {}) {
  let attempt = 0;
  for (;;) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const res = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: combined,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (res.status >= 500) {
        throw new UpstreamError(service, `${service} gaf HTTP ${res.status}`, {
          status: res.status,
          retryable: true,
        });
      }
      return { status: res.status, data };
    } catch (err) {
      if (signal?.aborted) throw new UpstreamError(service, "Opdracht geannuleerd", { code: "cancelled" });
      const isTimeout = timeout.aborted;
      const retryable = isTimeout || err instanceof TypeError || (err instanceof UpstreamError && err.retryable);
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
