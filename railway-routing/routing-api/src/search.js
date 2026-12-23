// Zoekmotor voor ritten: ruin-and-recreate met simulated annealing (SISRs, Christiaens en Vanden Berghe, 2020),
// voor open of gesloten ritten met asymmetrische wegafstanden. Rekent alleen met volgnummers en getallen.
//
// Knopen: 0..S-1 zijn vertrekpunten, S..N-1 zijn stops.
// Doel: som van de kost + vaste kost per gebruikte rit + zachte boete voor ritten buiten de werktijdband
//       + zware boete per niet ingeplande stop.
// Harde grenzen per wagen: stops, lading, km, rijtijd, werktijd en het einde van het werkvenster.

const f64 = (n) => new Float64Array(n);
const i32 = (n) => new Int32Array(n);

export function makeRng(seed) {
  let s = seed >>> 0;
  const mix = () => {
    s = (s + 0x9e3779b9) | 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = mix();
  let b = mix();
  let c = mix();
  let d = mix();
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/**
 * meanRemoved: gemiddeld aantal stops dat per stap uit de ritten gaat. maxString: hoogstens zoveel opeenvolgende stops per rit.
 * blink: kans dat een plaats overgeslagen wordt. split: kans om een stuk in het midden te laten staan; keepMore: kans dat dat
 * stuk niet verder groeit. Het artikel neemt 0,01; op een echte dag met 556 stops gaf 0,1 kortere ritten.
 * near: een stop alleen naast zijn dichtste buren proberen (0 = overal). whole: kans om een hele rit leeg te maken.
 * retry: is de dag te krap, dan zoveel van de stops die al zonder rit staan per stap opnieuw proberen (0 = allemaal), en
 * retryFull: met welke kans zo'n stop dan overal geprobeerd wordt in plaats van alleen naast zijn buren.
 * base: gewicht van een stop zonder rit in de zoektocht (0 = de zware boete van het probleem zelf). grow: zoveel komt er per
 * stap bij voor elke stop die zonder rit blijft.
 */
export const SEARCH_DEFAULTS = { meanRemoved: 10, maxString: 10, blink: 0.01, split: 0.5, keepMore: 0.1, near: 25, whole: 0, retry: 6, retryFull: 0.1, base: 0, grow: 0 };

/** Buren per stop, dichtste eerst, op de som van heen en terug. Hoogstens K per stop. */
export function neighbours(N, S, cost, K) {
  const n = N - S;
  const k = Math.max(0, Math.min(K, n - 1));
  const list = i32(Math.max(1, N * k));
  const keys = f64(n);
  for (let a = S; a < N; a++) {
    // Sleutel = afstand en volgnummer in één getal: zo sorteert een getallenlijst zonder vergelijkingsfunctie.
    for (let b = S; b < N; b++) keys[b - S] = a === b ? Infinity : (cost[a * N + b] + cost[b * N + a]) * N + b;
    keys.sort();
    for (let j = 0; j < k; j++) list[a * k + j] = keys[j] % N;
  }
  return { list, k };
}

/**
 * Zachte boete van een rit met L stops en werktijd w buiten de band. Te weinig werk weegt lichter (low) dan te veel: woog
 * het zwaarder dan een seconde rijden, dan zou een lichte rit omrijden om aan genoeg werktijd te komen. empty: boete voor een
 * wagen die niet rijdt terwijl iedereen moet rijden (useAll).
 */
export function bandPenalty(band, w, L) {
  if (!band) return 0;
  if (L === 0) return band.useAll ? band.empty ?? band.weight * band.lo : 0;
  if (w > band.hi) return band.weight * (w - band.hi);
  if (w < band.lo) return (band.low ?? band.weight) * (band.lo - w);
  return 0;
}

export class Search {
  constructor(p, seed = 1, params = {}) {
    this.p = p;
    this.par = { ...SEARCH_DEFAULTS, ...params };
    this.rng = makeRng(seed);
    const { N, S, V } = p;
    const n = N - S;
    let cap = 0;
    for (let r = 0; r < V; r++) cap = Math.max(cap, Math.min(n, p.maxStops[r]));
    this.CAP = cap + 2;
    this.seq = i32(V * this.CAP);
    this.arc = f64(V * this.CAP); // kost van het traject dat in positie k aankomt; positie len = terug naar het vertrekpunt
    this.tarc = f64(V * this.CAP); // rijtijd van hetzelfde traject
    this.len = i32(V);
    this.rCost = f64(V);
    this.rDrive = f64(V);
    this.rWork = f64(V); // rijtijd + stoptijd: voor de harde grenzen
    this.rBal = f64(V); // rijtijd + stoptijd waarmee de balans rekent
    this.rDist = f64(V);
    this.rLoad = f64(V);
    this.rPen = f64(V);
    this.routeOf = i32(N).fill(-1);
    this.pos = i32(N);
    this.absent = i32(n);
    this.nAbsent = 0;
    // welke wagens en stops meedoen: een deelprobleem gebruikt er maar een deel van
    this.R = i32(V);
    this.nR = 0;
    this.A = i32(n);
    this.nA = 0;
    // reserve om een stap terug te draaien
    this.sSeq = i32(V * this.CAP);
    this.sArc = f64(V * this.CAP);
    this.sTarc = f64(V * this.CAP);
    this.sLen = i32(V);
    this.sAgg = f64(V * 7);
    this.touchedMark = new Uint8Array(V);
    this.touched = i32(V);
    this.nTouched = 0;
    this.sAbsent = i32(n);
    this.sNAbsent = 0;
    this.sTotal = 0;
    this.order = i32(n);
    this.again = i32(N).fill(-1); // in welke stap een stop die al zonder rit stond opnieuw geprobeerd wordt
    this.seed = S;
    this.fresh = true;
    // Gewicht van een stop zonder rit. Met grow weegt ze zwaarder hoe langer ze blijft liggen.
    this.weight = f64(N).fill(this.par.base > 0 ? this.par.base : p.lost);
    this.absW = 0;
    this.sAbsW = 0;
    this.keyOf = f64(N);
    for (let i = S; i < N; i++) this.keyOf[i] = p.cost[p.start[0] * N + i];
    this.blinkIn = 0;
    this.blinkIn = this.nextBlink();
    // gelijke wagens: van alle lege gelijke wagens hoeft er maar één geprobeerd te worden
    this.klass = i32(V);
    const seen = new Map();
    for (let r = 0; r < V; r++) {
      const key = [p.start[r], p.maxStops[r], p.cap ? p.cap[r] : 0, p.maxDist[r], p.maxDrive[r], p.maxWork[r], p.maxEnd[r], p.fixed[r]].join("|");
      if (!seen.has(key)) seen.set(key, seen.size);
      this.klass[r] = seen.get(key);
    }
    this.klassSeen = i32(seen.size).fill(-1);
    this.rOrder = i32(V);
    this.rMark = i32(V).fill(-1);
    this.tick = 0;
    this.rOff = f64(V);
    this.total = 0;
    this.iterations = 0;
    this.best = null;
    this.bestTotal = Infinity;
    this.load([]);
  }

  nextBlink() {
    const b = this.par.blink;
    if (!(b > 0)) return 0x7fffffff;
    return 1 + Math.floor(Math.log(1 - this.rng()) / Math.log(1 - b));
  }

  /** Herbereken alles van rit r. */
  refresh(r) {
    const { N, cost, time, dist, service, balance, load, start, closed, fixed, band } = this.p;
    const { seq, arc, tarc, CAP, routeOf, pos } = this;
    const base = r * CAP;
    const L = this.len[r];
    let prev = start[r];
    let c = 0;
    let t = 0;
    let sv = 0;
    let bv = 0;
    let d = 0;
    let q = 0;
    for (let k = 0; k < L; k++) {
      const x = seq[base + k];
      const e = prev * N + x;
      arc[base + k] = cost[e];
      c += cost[e];
      t += tarc[base + k] = time[e];
      if (dist) d += dist[e];
      sv += service[x];
      bv += balance[x];
      if (load) q += load[x];
      routeOf[x] = r;
      pos[x] = k;
      prev = x;
    }
    if (L && closed) {
      const e = prev * N + start[r];
      arc[base + L] = cost[e];
      c += cost[e];
      t += tarc[base + L] = time[e];
      if (dist) d += dist[e];
    } else arc[base + L] = tarc[base + L] = 0;
    if (L) c += fixed[r];
    const pen = bandPenalty(band, t + bv, L);
    this.total += c + pen - this.rCost[r] - this.rPen[r];
    this.rCost[r] = c;
    this.rPen[r] = pen;
    this.rDrive[r] = t;
    this.rWork[r] = t + sv;
    this.rBal[r] = t + bv;
    this.rDist[r] = d;
    this.rLoad[r] = q;
  }

  /** Bewaar rit r zodat rollback() hem kan terugzetten. */
  touch(r) {
    if (this.touchedMark[r]) return;
    this.touchedMark[r] = 1;
    this.touched[this.nTouched++] = r;
    const base = r * this.CAP;
    const L = this.len[r];
    const { seq, sSeq, arc, sArc, tarc, sTarc, sAgg } = this;
    for (let k = 0; k < L; k++) {
      sSeq[base + k] = seq[base + k];
      sArc[base + k] = arc[base + k];
      sTarc[base + k] = tarc[base + k];
    }
    sArc[base + L] = arc[base + L];
    sTarc[base + L] = tarc[base + L];
    this.sLen[r] = L;
    const a = r * 7;
    sAgg[a] = this.rCost[r];
    sAgg[a + 1] = this.rDrive[r];
    sAgg[a + 2] = this.rWork[r];
    sAgg[a + 3] = this.rBal[r];
    sAgg[a + 4] = this.rDist[r];
    sAgg[a + 5] = this.rLoad[r];
    sAgg[a + 6] = this.rPen[r];
  }

  begin() {
    this.sNAbsent = this.nAbsent;
    for (let i = 0; i < this.nAbsent; i++) this.sAbsent[i] = this.absent[i];
    this.sTotal = this.total;
    this.sAbsW = this.absW;
  }

  commit() {
    for (let i = 0; i < this.nTouched; i++) this.touchedMark[this.touched[i]] = 0;
    this.nTouched = 0;
  }

  rollback() {
    const { seq, sSeq, arc, sArc, tarc, sTarc, sAgg, routeOf, pos, CAP } = this;
    for (let i = 0; i < this.nTouched; i++) {
      const r = this.touched[i];
      this.touchedMark[r] = 0;
      const base = r * CAP;
      const L = this.sLen[r];
      for (let k = 0; k < L; k++) {
        const x = sSeq[base + k];
        seq[base + k] = x;
        arc[base + k] = sArc[base + k];
        tarc[base + k] = sTarc[base + k];
        routeOf[x] = r;
        pos[x] = k;
      }
      arc[base + L] = sArc[base + L];
      tarc[base + L] = sTarc[base + L];
      this.len[r] = L;
      const a = r * 7;
      this.rCost[r] = sAgg[a];
      this.rDrive[r] = sAgg[a + 1];
      this.rWork[r] = sAgg[a + 2];
      this.rBal[r] = sAgg[a + 3];
      this.rDist[r] = sAgg[a + 4];
      this.rLoad[r] = sAgg[a + 5];
      this.rPen[r] = sAgg[a + 6];
    }
    this.nTouched = 0;
    this.nAbsent = this.sNAbsent;
    for (let i = 0; i < this.nAbsent; i++) {
      this.absent[i] = this.sAbsent[i];
      this.routeOf[this.absent[i]] = -1;
    }
    this.total = this.sTotal;
    this.absW = this.sAbsW;
  }

  /** Pas de totalen van rit r aan met de verschillen. */
  shift(r, dc, dt, ds, db, dd, dq) {
    this.rCost[r] += dc;
    this.rDrive[r] += dt;
    this.rWork[r] += dt + ds;
    this.rBal[r] += dt + db;
    this.rDist[r] += dd;
    this.rLoad[r] += dq;
    const pen = bandPenalty(this.p.band, this.rBal[r], this.len[r]);
    this.total += dc + pen - this.rPen[r];
    this.rPen[r] = pen;
  }

  /** Haal l opeenvolgende stops rond positie `at` uit rit r; met keep blijven er zoveel in het midden staan. */
  removeString(r, at, l, keep) {
    const { N, cost, time, dist, service, balance, load, start, closed, fixed } = this.p;
    const { seq, arc, tarc, pos, CAP, weight } = this;
    this.touch(r);
    const base = r * CAP;
    const L = this.len[r];
    const span = l + keep;
    const lo = Math.max(0, at - span + 1);
    const hi = Math.min(at, L - span);
    const s = lo + Math.floor(this.rng() * (hi - lo + 1));
    const kf = keep ? s + Math.floor(this.rng() * (l + 1)) : -1;
    let w = s;
    let prev = s > 0 ? seq[base + s - 1] : start[r];
    let dc = 0;
    let dt = 0;
    let dd = 0;
    let ds = 0;
    let db = 0;
    let dq = 0;
    let dw = 0;
    let cut = false;
    for (let k = s; k < L; k++) {
      const x = seq[base + k];
      dc -= arc[base + k];
      dt -= tarc[base + k];
      if (dist) dd -= dist[(k > 0 ? this.sSeq[base + k - 1] : start[r]) * N + x];
      if (k < s + span && !(keep && k >= kf && k < kf + keep)) {
        this.routeOf[x] = -1;
        this.absent[this.nAbsent++] = x;
        ds -= service[x];
        db -= balance[x];
        if (load) dq -= load[x];
        dw += weight[x];
        cut = true;
        continue;
      }
      const e = prev * N + x;
      const ca = cut ? cost[e] : arc[base + k];
      const ta = cut ? time[e] : tarc[base + k];
      seq[base + w] = x;
      arc[base + w] = ca;
      tarc[base + w] = ta;
      pos[x] = w++;
      dc += ca;
      dt += ta;
      if (dist) dd += dist[e];
      prev = x;
      cut = false;
    }
    dc -= arc[base + L];
    dt -= tarc[base + L];
    if (closed) {
      if (dist) dd -= dist[this.sSeq[base + L - 1] * N + start[r]];
      if (w > 0) {
        const e = prev * N + start[r];
        arc[base + w] = cost[e];
        tarc[base + w] = time[e];
        dc += cost[e];
        dt += time[e];
        if (dist) dd += dist[e];
      } else arc[base] = tarc[base] = 0;
    } else arc[base + w] = tarc[base + w] = 0;
    if (w === 0) dc -= fixed[r];
    this.len[r] = w;
    this.shift(r, dc, dt, ds, db, dd, dq);
    this.total += dw;
    this.absW += dw;
  }

  /** Haal stukken uit ritten rond een willekeurige stop. */
  ruin() {
    const { nbr, nk } = this.p;
    const { rng, par, R, nR, len } = this;
    let used = 0;
    for (let q = 0; q < nR; q++) if (len[R[q]]) used++;
    const placed = this.nA - this.nAbsent;
    if (!placed) return;
    if (par.whole > 0 && used > 1 && rng() < par.whole) return this.ruinWhole();
    const lm = Math.min(par.maxString, placed / used);
    const km = (4 * par.meanRemoved) / (1 + lm) - 1;
    const ks = Math.floor(rng() * km + 1);
    const seed = (this.seed = this.A[Math.floor(rng() * this.nA)]);
    const mark = this.rMark;
    const tick = ++this.tick;
    let done = 0;
    for (let j = -1; j < nk && done < ks; j++) {
      const c = j < 0 ? seed : nbr[seed * nk + j];
      const r = this.routeOf[c];
      if (r < 0 || mark[r] === tick) continue;
      mark[r] = tick;
      done++;
      const L = len[r];
      const l = Math.floor(rng() * Math.min(L, lm) + 1);
      let keep = 0;
      if (l > 1 && l < L && rng() < par.split) {
        keep = 1;
        // m groeit met kans 1 - keepMore tot hoogstens de rest van de rit
        while (keep < L - l && rng() > par.keepMore) keep++;
      }
      this.removeString(r, this.pos[c], l, keep);
    }
  }

  /** Maak een korte rit helemaal leeg: nodig om met minder wagens uit te komen. */
  ruinWhole() {
    const { R, nR, len, rng } = this;
    let pick = -1;
    for (let t = 0; t < 3; t++) {
      const r = R[Math.floor(rng() * nR)];
      if (len[r] && (pick < 0 || len[r] < len[pick])) pick = r;
    }
    if (pick >= 0) this.removeString(pick, 0, len[pick], 0);
  }

  /**
   * Kies welke stops deze stap een plaats zoeken en zet ze in `order`: alles wat er net uit ging en, als er al veel stops
   * zonder rit stonden, een greep daaruit met voorkeur voor stops dicht bij het stuk dat net leeg kwam. Geeft het aantal.
   */
  pickAbsent() {
    const { rng, order, absent, par } = this;
    const { N, cost } = this.p;
    const m = this.nAbsent;
    const old = this.sNAbsent;
    if (!(par.retry > 0) || this.fresh || old <= par.retry) {
      for (let i = 0; i < m; i++) order[i] = absent[i];
      this.nAbsent = 0;
      this.fresh = false;
      return m;
    }
    const row = this.seed * N;
    let k = 0;
    for (; k < par.retry; k++) {
      let j = k + Math.floor(rng() * (old - k));
      for (let t = 0; t < 2; t++) {
        const q = k + Math.floor(rng() * (old - k));
        if (cost[row + absent[q]] < cost[row + absent[j]]) j = q;
      }
      const x = absent[j];
      absent[j] = absent[k];
      absent[k] = x;
      order[k] = x;
      this.again[x] = this.tick;
    }
    const kept = old - k;
    for (let i = old; i < m; i++) order[k++] = absent[i];
    for (let i = 0; i < kept; i++) absent[i] = absent[i + par.retry];
    this.nAbsent = kept;
    return k;
  }

  /** Zet de losse stops terug, elk op zijn goedkoopste plaats. */
  recreate() {
    if (!this.nAbsent) return;
    const { rng, order, absent, keyOf, again } = this;
    const stamp = this.tick;
    const m = this.pickAbsent();
    for (let i = m - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = order[i];
      order[i] = order[j];
      order[j] = t;
    }
    const u = rng() * 7;
    if (u >= 4) {
      // 2/7 ver van het vertrekpunt eerst, 1/7 dichtbij eerst, anders willekeurig
      const sign = u < 6 ? 1 : -1;
      for (let i = 1; i < m; i++) {
        const x = order[i];
        const kx = sign * keyOf[x];
        let j = i - 1;
        while (j >= 0 && sign * keyOf[order[j]] < kx) {
          order[j + 1] = order[j];
          j--;
        }
        order[j + 1] = x;
      }
    }
    const { near, retryFull } = this.par;
    for (let i = 0; i < m; i++) {
      const x = order[i];
      const everywhere = again[x] !== stamp || rng() < retryFull;
      if (!(near ? this.insertNear(x, near, everywhere) : this.insert(x))) absent[this.nAbsent++] = x;
    }
  }

  /**
   * Ondergrens van wat het kost om stop c aan rit r toe te voegen, los van de plaats: vaste kost en de minste
   * verandering van de werktijdboete. Infinity als de rit vol zit, of als een gelijke lege wagen al geprobeerd is.
   */
  routeOffset(r, c, tick) {
    const { service, balance, load, cap, fixed, maxStops, maxWork, band } = this.p;
    const L = this.len[r];
    if (L >= maxStops[r] || (load && this.rLoad[r] + load[c] > cap[r]) || this.rWork[r] + service[c] > maxWork[r]) return Infinity;
    let off = 0;
    if (band) {
      if (L === 0 || this.rBal[r] < band.lo) off = -this.rPen[r];
      else if (this.rBal[r] + balance[c] > band.hi) off = band.weight * (this.rBal[r] + balance[c] - band.hi) - this.rPen[r];
    }
    if (L === 0) {
      const k = this.klass[r];
      if (this.klassSeen[k] === tick) return Infinity;
      this.klassSeen[k] = tick;
      off += fixed[r];
    }
    return off;
  }

  /**
   * Zoek de goedkoopste plaats voor stop c in rit r tussen posities lo en hi, beter dan `best`.
   * Geeft de positie in this.bp en de kost terug, of `best` als er niets beters is.
   */
  tryRoute(c, r, lo, hi, off, best) {
    const p = this.p;
    const { N, cost, costT, time, timeT, dist, distT, service, balance, start, closed, fixed, maxDist, maxDrive, maxWork, maxEnd, lead, band } = p;
    const { seq, arc, tarc } = this;
    const base = r * this.CAP;
    const L = this.len[r];
    const st = start[r];
    const row = c * N;
    for (let k = lo; k <= hi; k++) {
      const from = k > 0 ? seq[base + k - 1] : st;
      const next = k < L ? seq[base + k] : closed ? st : -1;
      let d = costT[row + from] - arc[base + k];
      if (next >= 0) d += cost[row + next];
      if (d + off >= best) continue;
      if (--this.blinkIn <= 0) {
        this.blinkIn = this.nextBlink();
        continue;
      }
      if (L === 0) d += fixed[r];
      let dt = timeT[row + from] - tarc[base + k];
      if (next >= 0) dt += time[row + next];
      if (this.rDrive[r] + dt > maxDrive[r]) continue;
      const w = this.rWork[r] + dt + service[c];
      if (w > maxWork[r]) continue;
      if (lead && w + lead[k === 0 ? c : seq[base]] > maxEnd[r]) continue;
      if (band) {
        const b = this.rBal[r] + dt + balance[c];
        d += (b > band.hi ? band.weight * (b - band.hi) : b < band.lo ? (band.low ?? band.weight) * (band.lo - b) : 0) - this.rPen[r];
        if (d >= best) continue;
      }
      if (dist) {
        let dd = distT[row + from];
        if (next >= 0) dd += dist[row + next] - (L ? dist[from * N + next] : 0);
        if (this.rDist[r] + dd > maxDist[r]) continue;
      }
      best = d;
      this.bp = k;
    }
    return best;
  }

  /** Volgorde waarin ritten geprobeerd worden: eerst die van de dichtste buren, zo vallen verre plaatsen snel af. */
  routeOrder(c) {
    const { nbr, nk } = this.p;
    const { routeOf, rOrder, R, nR } = this;
    const mark = this.rMark;
    const tick = ++this.tick;
    let m = 0;
    for (let j = 0; j < nk && j < 24 && m < 6; j++) {
      const r = routeOf[nbr[c * nk + j]];
      if (r >= 0 && mark[r] !== tick) {
        mark[r] = tick;
        rOrder[m++] = r;
      }
    }
    for (let q = 0; q < nR; q++) if (mark[R[q]] !== tick) rOrder[m++] = R[q];
    return rOrder;
  }

  /** Beste plaats in alle ritten. */
  insert(c) {
    const ord = this.routeOrder(c);
    const tick = ++this.tick;
    let best = Infinity;
    let br = -1;
    let bp = 0;
    for (let q = 0; q < this.nR; q++) {
      const r = ord[q];
      const off = this.routeOffset(r, c, tick);
      if (off === Infinity) continue;
      const d = this.tryRoute(c, r, 0, this.len[r], off, best);
      if (d < best) {
        best = d;
        br = r;
        bp = this.bp;
      }
    }
    if (br < 0) return false;
    this.place(c, br, bp);
    return true;
  }

  /** Beste plaats naast een van de K dichtste buren, of vooraan in een rit. Past er niets, dan met `everywhere` overal zoeken. */
  insertNear(c, K, everywhere = true) {
    const { nbr, nk } = this.p;
    const { routeOf, pos, rMark, rOff, R, nR } = this;
    const tick = ++this.tick;
    const m = K < nk ? K : nk;
    let best = Infinity;
    let br = -1;
    let bp = 0;
    for (let j = 0; j < m + nR; j++) {
      let r;
      let lo = 0;
      let hi = 0;
      if (j < m) {
        const v = nbr[c * nk + j];
        r = routeOf[v];
        if (r < 0) continue;
        lo = pos[v];
        hi = lo + 1;
      } else r = R[j - m];
      if (rMark[r] !== tick) {
        rMark[r] = tick;
        rOff[r] = this.routeOffset(r, c, tick);
      }
      if (rOff[r] === Infinity) continue;
      const d = this.tryRoute(c, r, lo, hi, rOff[r], best);
      if (d < best) {
        best = d;
        br = r;
        bp = this.bp;
      }
    }
    if (br < 0) return everywhere && this.insert(c);
    this.place(c, br, bp);
    return true;
  }

  /** Zet stop c in rit r op positie k0. */
  place(c, r, k0) {
    const { N, cost, time, dist, service, balance, load, start, closed, fixed } = this.p;
    const { seq, arc, tarc, len, pos, CAP } = this;
    this.touch(r);
    const base = r * CAP;
    const L = len[r];
    const from = k0 > 0 ? seq[base + k0 - 1] : start[r];
    const next = k0 < L ? seq[base + k0] : closed ? start[r] : -1;
    let dc = -arc[base + k0];
    let dt = -tarc[base + k0];
    let dd = 0;
    if (dist && L && next >= 0) dd -= dist[from * N + next];
    for (let k = L; k > k0; k--) {
      const x = seq[base + k - 1];
      seq[base + k] = x;
      pos[x] = k;
      arc[base + k + 1] = arc[base + k];
      tarc[base + k + 1] = tarc[base + k];
    }
    seq[base + k0] = c;
    pos[c] = k0;
    this.routeOf[c] = r;
    const e = from * N + c;
    dc += arc[base + k0] = cost[e];
    dt += tarc[base + k0] = time[e];
    if (dist) dd += dist[e];
    if (next >= 0) {
      const g = c * N + next;
      dc += arc[base + k0 + 1] = cost[g];
      dt += tarc[base + k0 + 1] = time[g];
      if (dist) dd += dist[g];
    } else arc[base + k0 + 1] = tarc[base + k0 + 1] = 0;
    if (L === 0) dc += fixed[r];
    len[r] = L + 1;
    this.shift(r, dc, dt, service[c], balance[c], dd, load ? load[c] : 0);
    this.total -= this.weight[c];
    this.absW -= this.weight[c];
  }

  /**
   * Laad ritten per wagen. Met `vehicles` en `stops` doet alleen dat deel mee: de rest bestaat niet voor deze zoektocht.
   * Een rit boven een harde grens verliest achteraan stops tot hij past; wat niet in een rit staat, wordt afwezig.
   */
  load(routes, { vehicles = null, stops = null } = {}) {
    const { V, N, S, maxStops } = this.p;
    const { R, A, CAP } = this;
    for (let i = 0; i < this.nTouched; i++) this.touchedMark[this.touched[i]] = 0;
    this.nTouched = 0;
    this.nR = 0;
    if (vehicles) for (const r of vehicles) R[this.nR++] = r;
    else for (let r = 0; r < V; r++) R[this.nR++] = r;
    this.nA = 0;
    if (stops) for (const x of stops) A[this.nA++] = x;
    else for (let x = S; x < N; x++) A[this.nA++] = x;
    this.len.fill(0);
    this.routeOf.fill(-1);
    this.rCost.fill(0);
    this.rPen.fill(0);
    this.total = 0;
    for (let q = 0; q < this.nR; q++) {
      const r = R[q];
      const base = r * CAP;
      let L = 0;
      for (const x of routes[r] ?? []) if (L < maxStops[r]) this.seq[base + L++] = x;
      this.len[r] = L;
      this.refresh(r);
      while (this.len[r] && !this.fits(r)) {
        this.routeOf[this.seq[base + this.len[r] - 1]] = -1;
        this.len[r]--;
        this.refresh(r);
      }
    }
    this.nAbsent = 0;
    for (let i = 0; i < this.nA; i++) if (this.routeOf[A[i]] < 0) this.absent[this.nAbsent++] = A[i];
    this.absW = 0;
    for (let i = 0; i < this.nAbsent; i++) this.absW += this.weight[this.absent[i]];
    this.total += this.absW;
    this.fresh = true;
    this.best = null;
    this.bestTotal = Infinity;
  }

  fits(r) {
    const p = this.p;
    if (this.len[r] === 0) return true;
    if (this.rDist[r] > p.maxDist[r] || this.rDrive[r] > p.maxDrive[r] || this.rWork[r] > p.maxWork[r]) return false;
    if (p.lead && this.rWork[r] + p.lead[this.seq[r * this.CAP]] > p.maxEnd[r]) return false;
    return !p.load || this.rLoad[r] <= p.cap[r];
  }

  /** Wegafstanden volgen niet altijd de driehoeksregel: een stop weglaten kan een rit net langer maken dan mag. */
  withinLimits() {
    for (let i = 0; i < this.nTouched; i++) if (!this.fits(this.touched[i])) return false;
    return true;
  }

  /** De ritten als lijst per wagen (alle wagens; een wagen die niet meedoet is leeg). */
  snapshot() {
    const out = [];
    for (let r = 0; r < this.p.V; r++) out.push(Array.from(this.seq.subarray(r * this.CAP, r * this.CAP + this.len[r])));
    return out;
  }

  /** De echte score: elke stop zonder rit weegt daarin even zwaar, los van het gewicht waarmee de zoektocht werkt. */
  score() {
    return this.total - this.absW + this.nAbsent * this.p.lost;
  }

  record() {
    const score = this.score();
    if (score < this.bestTotal - 1e-6) {
      this.bestTotal = score;
      this.best = this.snapshot();
    }
  }

  /** Stops die nog altijd zonder rit staan, zwaarder laten wegen. */
  heavier(steps) {
    const add = this.par.grow * steps;
    for (let i = 0; i < this.nAbsent; i++) this.weight[this.absent[i]] += add;
    this.total += add * this.nAbsent;
    this.absW += add * this.nAbsent;
  }

  /** Eén stap; geeft terug of ze aanvaard is. */
  step(T) {
    const before = this.total;
    this.begin();
    this.ruin();
    this.recreate();
    this.iterations++;
    const accepted = this.total < before - T * Math.log(1 - this.rng()) && this.withinLimits();
    if (accepted) {
      this.commit();
      this.record();
    } else this.rollback();
    if (this.par.grow > 0 && this.nAbsent && (this.iterations & 63) === 0) this.heavier(64);
    return accepted;
  }

  /** Koel af van tA naar tB, op tijd (ms) of op een vast aantal stappen. */
  run({ tA, tB, ms = null, iterations = null }) {
    const t0 = performance.now();
    const ratio = Math.log(tB / tA);
    let T = tA;
    for (let it = 0; ; it++) {
      if ((it & 127) === 0) {
        const f = iterations !== null ? it / iterations : (performance.now() - t0) / ms;
        if (f >= 1) break;
        T = tA * Math.exp(ratio * f);
      }
      this.step(T);
    }
    return this.bestTotal;
  }
}

/**
 * Bouw het probleem. cost, time en dist zijn tabellen N x N met eerst de vertrekpunten, dan de stops; ze komen in gedeeld
 * geheugen zodat elke rekendraad dezelfde tabel leest. Grenzen: één getal voor alle wagens of een lijst per wagen.
 * service telt voor de harde grenzen, balance voor de verdeling van het werk (standaard dezelfde).
 * lead: per stop hoeveel later (of vroeger, negatief) een rit vertrekt als ze met die stop begint; maxEnd is de grens op
 * vertrek + werktijd. band: gewenste werktijd per rit { lo, hi, weight, low, empty, useAll }.
 */
export function buildProblem({
  S = 1, V, start = null, closed = false, cost, time, dist = null, service, balance = null, load = null, cap = null,
  maxStops = null, maxDist = null, maxDrive = null, maxWork = null, maxEnd = null, lead = null, fixed = null, band = null, lost = null, nk = 400,
}) {
  const N = cost.length;
  const flat = (m) => {
    const a = new Int32Array(new SharedArrayBuffer(N * N * 4));
    for (let i = 0; i < N; i++) {
      const row = m[i];
      for (let j = 0; j < N; j++) a[i * N + j] = Math.round(row[j]);
    }
    return a;
  };
  const transpose = (a) => {
    const b = new Int32Array(new SharedArrayBuffer(N * N * 4));
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) b[j * N + i] = a[i * N + j];
    return b;
  };
  const per = (v) => (Array.isArray(v) || ArrayBuffer.isView(v) ? Float64Array.from(v, (x) => x ?? Infinity) : f64(V).fill(v ?? Infinity));
  const C = flat(cost);
  const T = time === cost ? C : flat(time);
  const CT = transpose(C);
  const TT = T === C ? CT : transpose(T);
  const D = dist && maxDist !== null ? flat(dist) : null;
  const { list, k } = neighbours(N, S, C, nk);
  const fix = fixed === null ? f64(V) : per(fixed);
  const work = per(maxWork);
  const ends = per(maxEnd);
  // Vertrekt elke rit op het gewone uur, dan is de grens op het einde gewoon een grens op de werktijd.
  if (!lead) for (let r = 0; r < V; r++) work[r] = Math.min(work[r], ends[r]);
  return {
    S, N, V, closed,
    start: start ? Int32Array.from(start) : i32(V),
    cost: C, costT: CT, time: T, timeT: TT, dist: D, distT: D ? transpose(D) : null,
    service: Float64Array.from(service), balance: Float64Array.from(balance ?? service),
    load: load ? Float64Array.from(load) : null, cap: load ? per(cap) : null,
    maxStops: per(maxStops), maxDist: per(maxDist), maxDrive: per(maxDrive), maxWork: work, maxEnd: ends,
    lead: lead ? Float64Array.from(lead) : null,
    // Een stop laten liggen moet altijd duurder zijn dan een extra wagen.
    fixed: fix, band, lost: lost ?? Math.max(5_000_000, 3 * Math.max(...fix)),
    nbr: list, nk: k,
  };
}

/** Reken een volledige oplossing na, los van de bijgehouden totalen van de zoektocht. */
export function evaluate(p, routes, band = p.band) {
  const { N, S, V, cost, time, dist, service, balance, load, start, closed, fixed } = p;
  const seen = new Uint8Array(N);
  let total = 0;
  let placed = 0;
  let double = 0;
  const per = [];
  for (let r = 0; r < V; r++) {
    const list = routes[r] ?? [];
    let prev = start[r];
    let c = 0;
    let drive = 0;
    let sv = 0;
    let bal = 0;
    let d = 0;
    let q = 0;
    for (const x of list) {
      if (seen[x]) double++;
      seen[x] = 1;
      placed++;
      const e = prev * N + x;
      c += cost[e];
      drive += time[e];
      if (dist) d += dist[e];
      sv += service[x];
      bal += balance[x];
      if (load) q += load[x];
      prev = x;
    }
    if (list.length && closed) {
      const e = prev * N + start[r];
      c += cost[e];
      drive += time[e];
      if (dist) d += dist[e];
    }
    const pen = bandPenalty(band, drive + bal, list.length);
    total += c + pen + (list.length ? fixed[r] : 0);
    const lead = p.lead && list.length ? p.lead[list[0]] : 0;
    const ok =
      list.length === 0 ||
      (list.length <= p.maxStops[r] && d <= p.maxDist[r] && drive <= p.maxDrive[r] && drive + sv <= p.maxWork[r] &&
        drive + sv + lead <= p.maxEnd[r] && (!load || q <= p.cap[r]));
    per.push({ cost: c, drive, work: drive + sv, balance: drive + bal, dist: d, load: q, stops: list.length, penalty: pen, ok });
  }
  const missing = N - S - placed;
  return { total: total + missing * p.lost, cost: per.reduce((s, x) => s + x.cost, 0), missing, double, ok: double === 0 && per.every((x) => x.ok), routes: per };
}

/** Past stop x als enige stop in wagen r? Zonder de km: langs een andere stop kan het met minder km dan rechtstreeks. */
export function fitsAlone({ N, start, closed, time, service, load, cap, maxStops, maxDrive, maxWork, maxEnd, lead }, x, r) {
  const drive = time[start[r] * N + x] + (closed ? time[x * N + start[r]] : 0);
  const work = drive + service[x];
  return maxStops[r] >= 1 && drive <= maxDrive[r] && work <= maxWork[r] && (!lead || work + lead[x] <= maxEnd[r]) && (!load || load[x] <= cap[r]);
}
