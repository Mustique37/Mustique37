import { createHash, timingSafeEqual } from "node:crypto";

// API-sleutelcontrole in constante tijd, via Authorization: Bearer <sleutel> of X-API-Key.
export function makeAuthenticator(apiKey) {
  const expected = createHash("sha256").update(apiKey, "utf8").digest();
  return function isAuthorized(headers) {
    let token = "";
    const authorization = headers["authorization"];
    if (typeof authorization === "string" && /^Bearer\s+/i.test(authorization)) {
      token = authorization.replace(/^Bearer\s+/i, "").trim();
    } else if (typeof headers["x-api-key"] === "string") {
      token = headers["x-api-key"].trim();
    }
    if (!token) return false;
    const received = createHash("sha256").update(token, "utf8").digest();
    return timingSafeEqual(received, expected);
  };
}

// Eenvoudige rem op foutieve pogingen per IP-adres.
export function makeFailureLimiter({ maxFailures = 20, windowMs = 60_000 } = {}) {
  const failures = new Map();
  return {
    isBlocked(ip, now = Date.now()) {
      const entry = failures.get(ip);
      if (!entry) return false;
      if (now - entry.start > windowMs) {
        failures.delete(ip);
        return false;
      }
      return entry.count >= maxFailures;
    },
    recordFailure(ip, now = Date.now()) {
      const entry = failures.get(ip);
      if (!entry || now - entry.start > windowMs) {
        failures.set(ip, { start: now, count: 1 });
      } else {
        entry.count += 1;
      }
      if (failures.size > 10_000) failures.clear();
    },
  };
}
