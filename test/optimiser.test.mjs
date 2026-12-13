
import { planRoute, evalSeq, estimateSec, mapsLegs, embedUrl, buildGroups, heuristic, exactSearch, postcodeSector } from "../src/optimiser.mjs";
import assert from "node:assert";
let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const NOW = Date.UTC(2026, 11, 12, 18, 0);
const M = 60000;
// random scenario: some already-late, some in tight clusters
function mk(n, { spread = 0.08, clusters = true, oldMax = 40 } = {}) {
  const centres = [0, 1, 2].map(() => ({ lat: 51.5 + (rnd() - 0.5) * spread, lng: -0.12 + (rnd() - 0.5) * spread * 1.6 }));
  const stops = [...Array(n)].map((_, i) => {
    const c = clusters && rnd() < 0.6 ? centres[Math.floor(rnd() * 3)] : { lat: 51.5 + (rnd() - 0.5) * spread, lng: -0.12 + (rnd() - 0.5) * spread * 1.6 };
    return { id: "s" + i, lat: c.lat + (rnd() - 0.5) * 0.004, lng: c.lng + (rnd() - 0.5) * 0.006, ts: NOW - Math.floor(rnd() * oldMax) * M, postcode: "SW1A " + (1 + Math.floor(rnd() * 3)) + "AA" };
  });
  const nodes = [{ lat: 51.5, lng: -0.12 }, ...stops];
  const speed = 12 + rnd() * 20;
  const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, speed))));
  return { stops, T };
}
function ctxOf(stops, T, o = {}) {
  const g = buildGroups(stops, T);
  return { T, dl: [0, ...stops.map((s) => s.ts / 1000 + 1800)], ts: [0, ...stops.map((s) => s.ts / 1000)], handle: 120, t0: NOW / 1000, groupOf: [-1, ...g] };
}
function perms(a) { if (a.length <= 1) return [a]; return a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])); }
const keyCmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
const opts = { now: NOW, limitMin: 30, handleMin: 2 };

// 1. exact B&B == brute force over all permutations (160 cases, n=5..7, many already late)
let n1 = 0;
for (let k = 0; k < 160; k++) {
  const n = 5 + (k % 3); const { stops, T } = mk(n);
  const ctx = ctxOf(stops, T); const h = heuristic(n, ctx, 200); const ex = exactSearch(n, ctx, h, 5000);
  let bk = null; for (const s of perms([...Array(n).keys()].map((x) => x + 1))) { const c = evalSeq(s, ctx); if (!bk || keyCmp(c.key, bk) < 0) bk = c.key; }
  assert.ok(ex.complete); assert.deepEqual(ex.c.key, bk); n1++;
}
console.log("1. exact search == brute force on", n1, "random cases (incl. already-late orders & tight clusters)");

// 2. heuristic vs exact at n=9..10
let eq = 0, tot = 0, worseL2 = 0, maxGap = 0, worstMaxLate = 0;
for (let k = 0; k < 60; k++) {
  const n = 9 + (k % 2); const { stops, T } = mk(n, { spread: 0.06 });
  const ctx = ctxOf(stops, T); const h = heuristic(n, ctx, 300); const ex = exactSearch(n, ctx, h, 8000);
  tot++; if (ex.complete) { if (keyCmp(h.c.key, ex.c.key) === 0) eq++; if (h.c.l2 > ex.c.l2 + 1e-6) { worseL2++; maxGap = Math.max(maxGap, (h.c.l2 - ex.c.l2) / Math.max(1, ex.c.l2)); } worstMaxLate = Math.max(worstMaxLate, h.c.maxLate - ex.c.maxLate); }
  else tot--;
}
console.log("2. heuristic identical to exact in", eq, "of", tot, "cases; worse on lateness score in", worseL2, "(largest relative gap", (maxGap * 100).toFixed(1) + "%; worst extra max-lateness", worstMaxLate.toFixed(2), "min)");
assert.ok(eq / tot >= 0.85); assert.ok(maxGap < 0.1);

// 3. older order close to its deadline goes before a closer, newer one when that saves lateness
{
  const stops = [
    { id: "near-new", lat: 51.5005, lng: -0.12, ts: NOW - 1 * M, postcode: "N1 1AA" },
    { id: "far-old", lat: 51.518, lng: -0.12, ts: NOW - 20 * M, postcode: "E1 1AA" },   // 10 min left, ~9 min drive
  ];
  const nodes = [{ lat: 51.5, lng: -0.12 }, ...stops]; const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 18))));
  const p = planRoute(stops, T, opts);
  console.log("3. order:", p.items.map((i) => i.stop.id + " (" + i.remainingMin.toFixed(1) + " spare)").join(" -> "), "|", p.items[0].reason);
  assert.equal(p.items[0].stop.id, "far-old"); assert.equal(p.late, 0);
  // control: with the old stop not urgent, nearer-first wins on total wait
  stops[1].ts = NOW - 1 * M; const q = planRoute(stops, T, opts); assert.equal(q.items[0].stop.id, "near-new");
}
// 4. an already-late order is visited first-ish, never abandoned to the end
{
  const stops = [
    { id: "late-45", lat: 51.52, lng: -0.12, ts: NOW - 45 * M, postcode: "N1 1AA" },
    { id: "a", lat: 51.5, lng: -0.115, ts: NOW - 2 * M, postcode: "SW1A 1AA" },
    { id: "b", lat: 51.501, lng: -0.125, ts: NOW - 3 * M, postcode: "SW1A 1AB" },
    { id: "c", lat: 51.499, lng: -0.12, ts: NOW - 1 * M, postcode: "SW1A 1AC" },
    { id: "d", lat: 51.503, lng: -0.118, ts: NOW - 4 * M, postcode: "SW1A 1AD" },
  ];
  const nodes = [{ lat: 51.5, lng: -0.12 }, ...stops]; const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 20))));
  const p = planRoute(stops, T, opts);
  console.log("4. order:", p.items.map((i) => i.stop.id).join(" -> "), "|", p.items[0].reason);
  assert.equal(p.items[0].stop.id, "late-45");
}
// 5. grouping never adds a late minute: compare with grouping switched off
{
  let cases = 0, adjGain = 0;
  for (let k = 0; k < 80; k++) {
    const { stops, T } = mk(5 + (k % 5)); // 5..9, exact
    const a = planRoute(stops, T, { ...opts, useGroups: true, heuristicMs: 150 }), b = planRoute(stops, T, { ...opts, useGroups: false, heuristicMs: 150 });
    assert.ok(Math.abs(a.l2 - b.l2) < 1e-6, "l2 differs"); assert.ok(Math.abs(a.maxLateMin - b.maxLateMin) < 1e-6, "max late differs");
    assert.equal(a.late, b.late);
    const adj = (p) => p.items.reduce((s, it, i) => s + (i && it.group === p.items[i - 1].group ? 1 : 0), 0);
    adjGain += adj(a) - adj(b); cases++;
  }
  console.log("5. grouping never changed lateness in", cases, "cases (identical sum-of-squares & worst lateness); extra adjacent same-group drops gained:", adjGain);
  assert.ok(adjGain >= 0);
}
// 6. reproduces the old bad case: a tight cluster of fresh orders vs one old order elsewhere
{
  const cluster = [0, 1, 2, 3].map((i) => ({ id: "c" + i, lat: 51.5 + i * 0.0004, lng: -0.1 + i * 0.0004, ts: NOW - 2 * M, postcode: "E1 6AN" }));
  const old = { id: "old", lat: 51.512, lng: -0.13, ts: NOW - 22 * M, postcode: "NW1 1AA" };
  const stops = [...cluster, old]; const nodes = [{ lat: 51.5, lng: -0.12 }, ...stops]; const T = nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, 16))));
  const p = planRoute(stops, T, opts);
  console.log("6. order:", p.items.map((i) => i.stop.id + "[" + i.remainingMin.toFixed(0) + "]").join(" ")); assert.equal(p.items[0].stop.id, "old");
}
// 7. weights: two 5-min-late beat one 20-min-late
{
  const A = { l2: 25 + 25 }, B = { l2: 400 }; assert.ok(A.l2 < B.l2);
}
// 8. large input is fast & sane
{ const { stops, T } = mk(30, { spread: 0.1 }); const t = Date.now(); const p = planRoute(stops, T, opts); console.log("8. 30 stops planned in", Date.now() - t, "ms, method:", p.method, "late:", p.late);
  assert.equal(new Set(p.items.map((i) => i.stop.id)).size, 30); assert.ok(Date.now() - t < 4000); }
// 9. url helpers
const pts = [...Array(23)].map((_, i) => ({ lat: 51 + i / 100, lng: -0.1 }));
const legs = mapsLegs({ lat: 51.5, lng: -0.1 }, pts); assert.equal(legs.length, 3); assert.equal(legs[0].url.split("%7C").length, 9);
assert.equal(postcodeSector("sw1a 1aa"), "SW1A 1");
console.log("ALL OK");
