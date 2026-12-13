
// Pure routing/optimisation logic. No DOM, no network. Times in seconds unless named Min.
export function haversineM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
// Fallback travel time (s): straight line * 1.35 road factor at an average speed (km/h)
export function estimateSec(a, b, kmh) {
  return (haversineM(a, b) * 1.35) / ((kmh || 24) / 3.6);
}
export function postcodeSector(pc) {
  const m = String(pc || "").toUpperCase().replace(/\s+/g, "").match(/^([A-Z]{1,2}\d[A-Z\d]?)(\d)[A-Z]{2}$/);
  return m ? m[1] + " " + m[2] : null;
}
// Group ids per stop (0-based array). Grouping is ONLY a tiny last-place tiebreak + a visual label.
export function buildGroups(stops, T, o = {}) {
  const groupSec = o.groupSec ?? 180, sectorSec = o.sectorSec ?? 420, maxSize = o.maxGroup ?? 6;
  const n = stops.length, parent = [...Array(n).keys()], size = Array(n).fill(1);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = Math.max(T[i + 1][j + 1], T[j + 1][i + 1]);
    const sameSector = postcodeSector(stops[i].postcode) && postcodeSector(stops[i].postcode) === postcodeSector(stops[j].postcode);
    if (d <= groupSec || (sameSector && d <= sectorSec)) pairs.push([d, i, j]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [, i, j] of pairs) {
    const a = find(i), b = find(j);
    if (a !== b && size[a] + size[b] <= maxSize) { parent[b] = a; size[a] += size[b]; }
  }
  const ids = new Map();
  return stops.map((_, i) => { const r = find(i); if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); });
}

/* ---------------------------------------------------------------------------
   OBJECTIVE
   Every order's clock is its logged time (server time when added, or the edited "came in at").
   w = total wait at delivery = arrival - logged time (minutes), includes time already waited.
   Cost per order (piecewise):
       w                                   for w <= target (30)        gentle
     + k1 * (w - target)^2                 for w >  target (30)        steep
     + k2 * (w - outer)^3                  for w >  outer  (40)        extremely steep, k2 >> k1
   Compared lexicographically:
     1. number of fairness-rule violations
     2. sum of costs
     3. the largest wait of any order
     4. finish time
     5. grouping bonus - last
   FAIRNESS: a newer order may be served before an older one only if it is "on the way":
     it delays the older order by at most the allowance (default 3 min) AND the older order
     still arrives within the target (30). Otherwise oldest-first wins.
--------------------------------------------------------------------------- */
export function orderCost(w, P) {
  let c = Math.max(0, w);
  if (w > P.target) c += P.k1 * (w - P.target) ** 2;
  if (w > P.outer) c += P.k2 * (w - P.outer) ** 3;
  return c;
}
function arrivalsOf(seq, ctx) {
  let t = ctx.t0, last = 0; const arr = [];
  for (const i of seq) { const a = t + ctx.T[last][i]; arr.push(a); t = a + ctx.handle; last = i; }
  return arr;
}
export function fairnessViolations(seq, arr, ctx) {
  const { ts, P } = ctx;
  let viol = 0;
  for (let a = 0; a < seq.length; a++) for (let b = a + 1; b < seq.length; b++) {
    const first = seq[a], later = seq[b];
    if (!(ts[first] > ts[later])) continue;      // candidate only if the earlier-served one is NEWER
    const older = later;
    const alt = seq.slice(); alt.splice(b, 1); alt.splice(a, 0, older);   // older moved directly before the newer one
    const altArr = arrivalsOf(alt, ctx)[a];
    const delayMin = (arr[b] - altArr) / 60;
    const olderWait = (arr[b] - ts[older]) / 60;
    if (!(delayMin <= P.allow + 1e-9 && olderWait < P.target)) viol++;
  }
  return viol;
}
const q = (x) => Math.round(x * 100);
export function evalSeq(seq, ctx) {
  const { ts, groupOf, P } = ctx;
  const arr = arrivalsOf(seq, ctx);
  let cost = 0, maxWait = 0, late = 0, adj = 0, prevG = -1, t = ctx.t0;
  seq.forEach((i, k) => {
    const w = (arr[k] - ts[i]) / 60;
    cost += orderCost(w, P); if (w > maxWait) maxWait = w; if (w > P.target) late++;
    if (groupOf && groupOf[i] === prevG && prevG !== -1) adj++;
    prevG = groupOf ? groupOf[i] : -1;
    t = arr[k] + ctx.handle;
  });
  const viol = seq.length > 1 ? fairnessViolations(seq, arr, ctx) : 0;
  const c = { viol, cost, maxWait, finish: t, adj, late, arr };
  c.key = [viol, q(cost), q(maxWait), Math.round(t), -adj];
  return c;
}
function cmpKey(a, b, len = 5) {
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
const better = (a, b) => cmpKey(a.key, b.key) < 0;

function insertionBuild(order, ctx) {
  let seq = [], cur = null;
  for (const i of order) {
    let bs = null, bc = null;
    for (let p = 0; p <= seq.length; p++) {
      const s = seq.slice(0, p).concat([i], seq.slice(p));
      const c = evalSeq(s, ctx);
      if (!bc || better(c, bc)) { bc = c; bs = s; }
    }
    seq = bs; cur = bc;
  }
  return { seq, c: cur };
}
function localSearch(seq, ctx, deadline) {
  const n = seq.length; let cur = evalSeq(seq, ctx), improved = true;
  while (improved && Date.now() < deadline) {
    improved = false;
    for (let a = 0; a < n - 1; a++) for (let b = a + 1; b < n; b++) { // swap
      const s = seq.slice(); [s[a], s[b]] = [s[b], s[a]];
      const c = evalSeq(s, ctx); if (better(c, cur)) { seq = s; cur = c; improved = true; }
    }
    for (let a = 0; a < n - 1; a++) for (let b = a + 1; b < n; b++) { // 2-opt reversal
      const s = seq.slice(0, a).concat(seq.slice(a, b + 1).reverse(), seq.slice(b + 1));
      const c = evalSeq(s, ctx); if (better(c, cur)) { seq = s; cur = c; improved = true; }
    }
    for (let len = 1; len <= 3; len++) for (let a = 0; a + len <= n; a++) { // or-opt: move a segment
      const seg = seq.slice(a, a + len), rest = seq.slice(0, a).concat(seq.slice(a + len));
      for (let p = 0; p <= rest.length; p++) {
        if (p === a) continue;
        const s = rest.slice(0, p).concat(seg, rest.slice(p));
        const c = evalSeq(s, ctx); if (better(c, cur)) { seq = s; cur = c; improved = true; break; }
      }
      if (improved) break;
    }
  }
  return { seq, c: cur };
}
export function heuristic(n, ctx, budgetMs = 1200) {
  const deadline = Date.now() + budgetMs;
  const edf = [...Array(n).keys()].map((x) => x + 1).sort((a, b) => ctx.dl[a] - ctx.dl[b]);
  const seeds = [];
  seeds.push(insertionBuild(edf, ctx));                                    // earliest-deadline-first + best insertion
  seeds.push({ seq: edf.slice(), c: evalSeq(edf, ctx) });                  // plain EDF
  { // nearest-next with an urgency bias
    const left = new Set(edf), seq = []; let t = ctx.t0, last = 0;
    while (left.size) {
      let bi = -1, bs = Infinity;
      for (const i of left) { const a = t + ctx.T[last][i]; const s = a - Math.min(0, ctx.dl[i] - a) * 3 + (ctx.dl[i] - a < 300 ? -1e6 + (ctx.dl[i] - a) : 0); if (s < bs) { bs = s; bi = i; } }
      left.delete(bi); seq.push(bi); t += ctx.T[last][bi] + ctx.handle; last = bi;
    }
    seeds.push({ seq, c: evalSeq(seq, ctx) });
  }
  let best = null;
  for (const s of seeds) { const r = localSearch(s.seq, ctx, deadline); if (!best || better(r.c, best.c)) best = r; }
  // iterated local search: perturb the best plan (random swaps / segment moves) and re-optimise
  let rs = 12345; const rnd = () => ((rs = (rs * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let it = 0; it < 60 && n > 3 && Date.now() < deadline; it++) {
    let s = best.seq.slice();
    const kicks = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < kicks; k++) {
      if (rnd() < 0.5) { const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n); [s[a], s[b]] = [s[b], s[a]]; }
      else { const a = Math.floor(rnd() * n), len = 1 + Math.floor(rnd() * 3); const seg = s.splice(a, len); const p = Math.floor(rnd() * (s.length + 1)); s.splice(p, 0, ...seg); }
    }
    const r = localSearch(s, ctx, deadline);
    if (better(r.c, best.c)) best = r;
  }
  return best;
}
// Branch & bound with an admissible lower bound; returns {seq,c,complete}
export function exactSearch(n, ctx, incumbent, budgetMs = 900) {
  const { T, ts, handle, t0, P } = ctx;
  const minIn = Array(n + 1).fill(Infinity);
  for (let j = 1; j <= n; j++) for (let i = 0; i <= n; i++) if (i !== j) minIn[j] = Math.min(minIn[j], T[i][j]);
  let best = incumbent, bestKey = incumbent.c.key;
  const order = [...Array(n).keys()].map((x) => x + 1).sort((a, b) => ts[a] - ts[b]);
  const used = Array(n + 1).fill(false), seq = [];
  const t0w = Date.now(); let nodes = 0, aborted = false;
  function dfs(last, t, cost, depth) {
    if (aborted) return;
    if ((++nodes & 511) === 0 && Date.now() - t0w > budgetMs) { aborted = true; return; }
    if (depth === n) {
      const c = evalSeq(seq, ctx);
      if (cmpKey(c.key, bestKey) < 0) { best = { seq: seq.slice(), c }; bestKey = c.key; }
      return;
    }
    if (bestKey[0] === 0) {
      let bc = cost;
      for (const j of order) if (!used[j]) bc += orderCost((t + minIn[j] - ts[j]) / 60, P);
      if (q(bc) > bestKey[1]) return;
    }
    for (const i of order) {
      if (used[i]) continue;
      const a = t + T[last][i];
      used[i] = true; seq.push(i);
      dfs(i, a + handle, cost + orderCost((a - ts[i]) / 60, P), depth + 1);
      used[i] = false; seq.pop();
      if (aborted) return;
    }
  }
  dfs(0, t0, 0, 0);
  return { ...best, complete: !aborted };
}
// stops: [{id, lat, lng, ts(ms order time), postcode}]; T: travel-time matrix (s), node 0 = start.
// opts: {now(ms), limitMin, handleMin, exactMax, useGroups}
export function planRoute(stops, T, opts) {
  const n = stops.length;
  const P = { target: opts.limitMin ?? 30, outer: opts.outerMin ?? 40, allow: opts.allowMin ?? 3, k1: opts.k1 ?? 3, k2: opts.k2 ?? 20 };
  if (P.outer < P.target) P.outer = P.target;
  const limit = P.target * 60, handle = (opts.handleMin ?? 2) * 60;
  const t0 = opts.now / 1000;
  if (!n) return { items: [], late: 0, lateList: [], over40: [], finish: t0 * 1000, hasGroups: false, method: "none" };
  const ts = [0, ...stops.map((s) => s.ts / 1000)];
  const dl = ts.map((x, i) => (i ? x + limit : 0));
  const g0 = opts.useGroups === false ? stops.map((_, i) => i) : buildGroups(stops, T, opts);
  const groupOf = [-1, ...g0];
  const ctx = { T, dl, ts, handle, t0, groupOf, P };
  let best = heuristic(n, ctx, opts.heuristicMs ?? 1200), method = "heuristic";
  if (n <= (opts.exactMax ?? 10)) {
    const ex = exactSearch(n, ctx, best, opts.exactMs ?? 700);
    best = { seq: ex.seq, c: ex.c }; method = ex.complete ? "exact" : "heuristic (exact search timed out)";
  }
  const { seq, c } = best;
  const items = seq.map((i, k) => {
    const s = stops[i - 1], arrival = c.arr[k];
    return {
      stop: s, idx: i - 1, group: g0[i - 1],
      arrival: arrival * 1000, deadline: dl[i] * 1000, outer: (ts[i] + P.outer * 60) * 1000,
      waitMin: (arrival - ts[i]) / 60,
      waitNowMin: (t0 - ts[i]) / 60,
      leftNowMin: (dl[i] - t0) / 60,
      remainingMin: (dl[i] - arrival) / 60,
      late: (arrival - ts[i]) / 60 > P.target,
      overOuter: (arrival - ts[i]) / 60 > P.outer,
      overdueNow: t0 > dl[i],
      legSec: T[k === 0 ? 0 : seq[k - 1]][i],
    };
  });
  items.forEach((it, k) => { it.reason = reasonFor(it, k, items, P); });
  const mk = (x) => ({ id: x.stop.id, postcode: x.stop.postcode, note: x.stop.note, waitMin: x.waitMin, overMin: x.waitMin - P.target, overdueNow: x.overdueNow, pos: items.indexOf(x) + 1 });
  const lateList = items.filter((x) => x.late).map(mk);
  return { items, late: lateList.length, lateList, over40: items.filter((x) => x.overOuter).map(mk), cost: c.cost, violations: c.viol, maxWaitMin: c.maxWait, finish: c.finish * 1000, hasGroups: new Set(g0).size < n, method, P };
}
function reasonFor(it, k, items, P) {
  const pos = (j) => "#" + (j + 1), prev = items[k - 1], next = items[k + 1];
  const r = (x) => Math.max(1, Math.round(x));
  if (it.overOuter) return "over the " + P.outer + "-min outer limit — soonest possible";
  if (it.overdueNow) return k === 0 ? "already over " + P.target + " min — go first" : "already over " + P.target + " min — soonest possible";
  if (it.late) return "will wait " + Math.ceil(it.waitMin) + " min — best possible";
  if (it.waitNowMin >= 20) return "waiting " + Math.floor(it.waitNowMin) + " min already — priority";
  if (it.leftNowMin <= 10) return "due in " + r(it.leftNowMin) + " min" + (k === 0 ? " — most urgent" : "");
  if (prev && it.legSec <= P.allow * 60 && items.slice(k + 1).some((x) => x.stop.ts < it.stop.ts)) return "on the way (adds ≤" + P.allow + " min)";
  if (prev && prev.group === it.group) return "grouped with " + pos(k - 1);
  if (next && next.group === it.group) return "grouped with " + pos(k + 1);
  if (next && it.stop.ts < next.stop.ts) return "oldest first — waiting " + Math.floor(it.waitNowMin) + " min";
  return "fits the route — " + r(it.leftNowMin) + " min left";
}
// colour by predicted total wait at delivery: green < 20, amber 20-30, red 30-40, dark red > 40
export function statusOf(item, P) {
  const target = (P && P.target) || 30, outer = (P && P.outer) || 40;
  const w = item.waitMin;
  if (w > outer) return "darkred";
  if (w > target) return "red";
  if (w >= 20) return "amber";
  return "green";
}
// Google Maps URL helpers (waypoint limit: 9 per URL => up to 10 stops per leg)
const ll = (p) => p.lat.toFixed(6) + "," + p.lng.toFixed(6);
export function mapsLegs(start, stops, perLeg = 10) {
  const legs = [];
  for (let i = 0; i < stops.length; i += perLeg) {
    const chunk = stops.slice(i, i + perLeg);
    const origin = i === 0 ? start : stops[i - 1];
    let u = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(ll(chunk[chunk.length - 1]));
    if (origin) u += "&origin=" + encodeURIComponent(ll(origin));
    if (chunk.length > 1) u += "&waypoints=" + chunk.slice(0, -1).map((p) => encodeURIComponent(ll(p))).join("%7C");
    legs.push({ from: i + 1, to: i + chunk.length, url: u });
  }
  return legs;
}
export function stopUrl(p) {
  return "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(ll(p));
}
export function embedUrl(start, stops) {
  const pts = (start ? [start] : []).concat(stops).slice(0, 11);
  if (pts.length === 1) return "https://maps.google.com/maps?q=" + ll(pts[0]) + "&z=15&output=embed";
  return "https://maps.google.com/maps?saddr=" + ll(pts[0]) + "&daddr=" + pts.slice(1).map(ll).join("+to:") + "&dirflg=d&output=embed";
}

// Shared start of the route: the most recently delivered drop (unless the driver pressed "back at base"
// after it), otherwise base. gps override is per-device and optional.
export function currentStart(orders, shift, base) {
  const resetAt = (shift && shift.resetAt) || 0;
  const done = (orders || []).filter((o) => o.delivered && o.deliveredAt && o.deliveredAt > resetAt)
    .sort((a, b) => (b.deliveredAt - a.deliveredAt) || ((b.created || 0) - (a.created || 0)));
  if (done.length) { const o = done[0]; return { lat: o.lat, lng: o.lng, kind: "last", id: o.id, label: o.postcode || o.label || "last drop", note: o.note || "", at: o.deliveredAt }; }
  if (base) return { lat: base.lat, lng: base.lng, kind: "base", label: base.label || "base" };
  return null;
}
// Per-stop Google Maps link: from the previous point in the plan (stop 1 from the current position) to this stop.
export function legUrl(from, to) {
  let u = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(ll(to));
  if (from) u += "&origin=" + encodeURIComponent(ll(from));
  return u;
}
