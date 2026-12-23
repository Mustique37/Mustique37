// Voortgang in tijd. Elke stap krijgt vooraf een verwachte duur, en het percentage is het deel van de hele rekentijd dat voorbij
// is. De balk loopt zo gelijk met de klok, ook tijdens een stap die zelf niets meldt, en de app weet hoelang het nog duurt.

// Duurt een stap langer dan verwacht, dan houdt hij dit deel van zijn tijd over: de balk vertraagt, maar staat nooit stil.
const REST = 0.02;

/** Verwachte duur in ms van de stappen zonder vaste rekentijd, gemeten op echte dagen van 500 tot 2.500 stops. */
export const EXPECTED = {
  zones: 500,
  table: (n) => 300 + n * n * 0.0135,
  start: (n) => 300 + n * n * 0.018,
  full: (n) => 500 + 18_000 * (n / 556) ** 2.5,
  roads: (routes) => 200 + routes * 30,
};

/**
 * Waar de balk staat, van 0 tot 1. Binnen een stap verdeelt de klok wat nog rest: valt een stap korter of langer uit dan
 * verwacht, of komt er een stap bij, dan loopt de balk daarna sneller of trager, zonder sprong en nooit achteruit.
 */
function where({ stepAt, stepMs, restMs, from }, now) {
  const since = Math.max(0, now - stepAt);
  const left = Math.max(stepMs * REST, stepMs - since) + restMs;
  return { left, share: since + left > 0 ? from + ((1 - from) * since) / (since + left) : from };
}

/** De stand op dit moment, zonder de interne tijden: het percentage, en hoeveel seconden het naar verwachting nog duurt. */
export function progressNow(progress, now = Date.now()) {
  if (!progress?.clock) return progress;
  const { clock, ...shown } = progress;
  const { left, share } = where(clock, now);
  return { ...shown, percent: Math.min(99, Math.floor(100 * share + 1e-6)), remainingS: Math.ceil(left / 1000) };
}

/**
 * Houdt de stappen van één berekening bij en meldt elke verandering.
 * plan() legt de stappen vast met hun verwachte duur, step() begint aan een stap, skip() laat stappen vallen en note() geeft
 * tussendoor een andere tekst.
 */
export function createTimeline(onProgress, now = Date.now) {
  let expected = new Map();
  let info = {};
  let clock = null;
  const emit = () => onProgress({ ...progressNow({ ...info, clock }, now()), clock });
  return {
    plan(steps) {
      expected = new Map(steps);
    },
    /** ms: verwachte duur van een stap die niet vooraf gepland was, of waarvan de duur intussen beter bekend is. */
    step(key, text, ms = expected.get(key) ?? 0) {
      const stepAt = now();
      const from = clock ? where(clock, stepAt).share : 0;
      // Wat voor deze stap stond, is voorbij.
      if (expected.has(key)) {
        for (const k of [...expected.keys()]) {
          expected.delete(k);
          if (k === key) break;
        }
      }
      info = text;
      clock = { stepAt, stepMs: ms, restMs: [...expected.values()].reduce((sum, v) => sum + v, 0), from };
      emit();
    },
    /** Stappen die toch niet komen, tellen niet meer mee voor de tijd die nog rest. */
    skip(...keys) {
      for (const key of keys) expected.delete(key);
    },
    note(text) {
      info = { ...info, ...text };
      emit();
    },
    done(text) {
      onProgress({ ...text, percent: 100, remainingS: 0 });
    },
  };
}
