const METERS_PER_DEGREE = 111_195;

/**
 * Dunt een weglijn uit (Douglas-Peucker): alleen de punten blijven die nodig zijn om overal hoogstens `toleranceM` meter naast de
 * echte weg te liggen. Punten zijn [lng, lat].
 */
export function thinLine(line, toleranceM) {
  if (line.length < 3) return line;
  const scale = METERS_PER_DEGREE * Math.cos((line[0][1] * Math.PI) / 180);
  const x = line.map((p) => p[0] * scale);
  const y = line.map((p) => p[1] * METERS_PER_DEGREE);
  const keep = new Set([0, line.length - 1]);
  const parts = [[0, line.length - 1]];
  while (parts.length) {
    const [a, b] = parts.pop();
    const dx = x[b] - x[a];
    const dy = y[b] - y[a];
    const length2 = dx * dx + dy * dy;
    let far = toleranceM * toleranceM;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      // Afstand tot het stuk zelf, niet tot de doorgetrokken lijn: een straat in en weer uit blijft zo op de kaart staan.
      const s = length2 ? Math.min(1, Math.max(0, ((x[i] - x[a]) * dx + (y[i] - y[a]) * dy) / length2)) : 0;
      const d = (x[i] - x[a] - s * dx) ** 2 + (y[i] - y[a] - s * dy) ** 2;
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (at < 0) continue;
    keep.add(at);
    parts.push([a, at], [at, b]);
  }
  return line.filter((_, i) => keep.has(i));
}
