
import { planRoute, evalSeq, estimateSec, buildGroups, heuristic, exactSearch, fairnessViolations } from "../src/optimiser.mjs";
import assert from "node:assert";
let seed = 5; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const NOW = Date.UTC(2026, 11, 13, 12, 0), M = 60000;
const opts = { now: NOW, limitMin: 30, outerMin: 40, allowMin: 3, handleMin: 2 };
function mk(n, oldMax = 35) {
  const cs = [0, 1, 2].map(() => ({ lat: 50.375 + (rnd() - 0.5) * 0.06, lng: -4.14 + (rnd() - 0.5) * 0.09 }));
  const stops = [...Array(n)].map((_, i) => { const c = rnd() < 0.6 ? cs[Math.floor(rnd() * 3)] : { lat: 50.375 + (rnd() - 0.5) * 0.06, lng: -4.14 + (rnd() - 0.5) * 0.09 };
    return { id: "s" + i, lat: c.lat + (rnd() - 0.5) * 0.004, lng: c.lng + (rnd() - 0.5) * 0.006, ts: NOW - Math.floor(rnd() * oldMax) * M, postcode: "PL4 6A" + "ABCDEFGH"[i % 8] }; });
  const nodes = [{ lat: 50.372, lng: -4.142 }, ...stops]; const sp = 12 + rnd() * 18;
  return { stops, T: nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, sp)))) };
}
function ctxOf(stops, T) { const g = buildGroups(stops, T); return { T, dl: [0, ...stops.map((s) => s.ts / 1000 + 1800)], ts: [0, ...stops.map((s) => s.ts / 1000)], handle: 120, t0: NOW / 1000, groupOf: [-1, ...g], P: { target: 30, outer: 40, allow: 3, k1: 3, k2: 20 } }; }
function perms(a) { if (a.length <= 1) return [a]; return a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])); }
const kc = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

// A. OJ's case: old order waited 24 min, new order close to current position appears
{
  const cur = { lat: 50.3720, lng: -4.1420 };           // driver at last delivered drop
  const oldOrder = { id: "OLD24", lat: 50.3696, lng: -4.1430, ts: NOW - 24 * M, postcode: "PL1 2AA" };  // ~3.5 km away
  const newClose = { id: "NEW", lat: 50.3735, lng: -4.1400, ts: NOW - 0 * M, postcode: "PL1 2HJ" };     // right next to driver, not on the way to OLD
  const stops = [oldOrder, newClose]; const nodes = [cur, ...stops];
  const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 20))));
  const p = planRoute(stops, T, opts);
  console.log("A. old(24 min) + new close-to-driver:", p.items.map((i) => i.stop.id + " wait@delivery " + i.waitMin.toFixed(1)).join(" -> "));
  assert.equal(p.items[0].stop.id, "OLD24");
}
// A2. new order genuinely on the way to the old one (<=3 min detour, old still under 30) may go first
{
  const cur = { lat: 50.3720, lng: -4.1420 };
  const oldOrder = { id: "OLD10", lat: 50.3696, lng: -4.1430, ts: NOW - 10 * M, postcode: "PL1 2AA" };
  const onWay = { id: "ONWAY", lat: 50.3820, lng: -4.1240, ts: NOW - 1 * M, postcode: "PL4 8AA" };  // roughly between
  const stops = [oldOrder, onWay]; const nodes = [cur, ...stops];
  const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 20))));
  const direct = T[0][1], via = T[0][2] + 120 + T[2][1];
  const p = planRoute(stops, T, opts);
  console.log("A2. detour if on-way first:", ((via - direct) / 60).toFixed(1), "min ->", p.items.map((i) => i.stop.id).join(" -> "));
}
// A3. old order waited 24 min, new one is on the way but old would pass 30 -> old first
{
  const cur = { lat: 50.3720, lng: -4.1420 };
  const oldOrder = { id: "OLD26", lat: 50.3696, lng: -4.1430, ts: NOW - 26 * M, postcode: "PL1 2AA" };
  const onWay = { id: "ONWAY", lat: 50.3820, lng: -4.1240, ts: NOW - 1 * M, postcode: "PL4 8AA" };
  const stops = [oldOrder, onWay]; const nodes = [cur, ...stops];
  const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 14))));
  const p = planRoute(stops, T, opts);
  console.log("A3. old 26 min, on-way new:", p.items.map((i) => i.stop.id + " " + i.waitMin.toFixed(1)).join(" -> "));
  assert.equal(p.items[0].stop.id, "OLD26");
}
// B. exact search == brute force
let ok = 0;
for (let k = 0; k < 120; k++) {
  const n = 5 + (k % 3); const { stops, T } = mk(n, [20, 35, 50][k % 3]); const ctx = ctxOf(stops, T);
  const h = heuristic(n, ctx, 150); const ex = exactSearch(n, ctx, h, 8000);
  let bk = null; for (const s of perms([...Array(n).keys()].map((x) => x + 1))) { const c = evalSeq(s, ctx); if (!bk || kc(c.key, bk) < 0) bk = c.key; }
  assert.ok(ex.complete); assert.deepEqual(ex.c.key, bk); ok++;
}
console.log("B. exact search == brute force on", ok, "random cases");
// C. heuristic vs exact, n = 8..11
let same = 0, tot = 0, timeouts = 0;
for (let k = 0; k < 80; k++) {
  const n = 8 + (k % 4); const { stops, T } = mk(n, [20, 35, 50][k % 3]); const ctx = ctxOf(stops, T);
  const h = heuristic(n, ctx, 300); const ex = exactSearch(n, ctx, h, 6000);
  if (!ex.complete) { timeouts++; continue; } tot++; if (kc(h.c.key, ex.c.key) === 0) same++;
}
console.log("C. heuristic identical to exact in", same, "/", tot, "(exact timeouts", timeouts + ")");
// D. chosen plans never break fairness when a fair plan exists (oldest-first is always fair)
let viol = 0;
for (let k = 0; k < 60; k++) { const { stops, T } = mk(4 + (k % 7), 40); const p = planRoute(stops, T, { ...opts, heuristicMs: 200 }); if (p.violations) viol++; }
console.log("D. plans with a fairness violation:", viol, "of 60"); assert.equal(viol, 0);
// E. timing
for (const n of [8, 11, 14, 22]) { const { stops, T } = mk(n, 40); const t = Date.now(); const p = planRoute(stops, T, opts); console.log("E. n=" + n, Date.now() - t, "ms", p.method); }
console.log("ALL OK");
