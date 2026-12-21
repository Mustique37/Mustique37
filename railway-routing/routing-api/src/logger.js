// Gestructureerde logging zonder persoonsgegevens.
// Alleen getallen, booleans en korte technische teksten komen in de logs.
// Coördinaten, adressen, namen, telefoonnummers en stop-id's worden nooit gelogd.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const BLOCKED_KEY = /(lat|lng|lon|coord|location|address|adres|name|naam|phone|telefoon|email|stop_?id|barcode|order)/i;

function sanitize(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) {
    if (BLOCKED_KEY.test(key)) continue;
    if (value === null || typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    } else if (typeof value === "string") {
      out[key] = value.length > 200 ? `${value.slice(0, 200)}…` : value;
    }
    // Arrays en objecten worden bewust weggelaten.
  }
  return out;
}

export function createLogger(level = "info", sink = (line) => process.stdout.write(`${line}\n`)) {
  const min = LEVELS[level] ?? LEVELS.info;
  const write = (lvl, msg, fields) => {
    if (LEVELS[lvl] < min) return;
    sink(JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg, ...sanitize(fields) }));
  };
  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
  };
}

export { sanitize };
