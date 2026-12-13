
import { planRoute, heuristic, exactSearch, buildGroups, estimateSec } from "../src/optimiser.mjs";
let seed = 99; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const NOW = Date.UTC(2026, 11, 12, 18, 0), M = 60000;
function mk(n, oldMax, spread) {
  const cs = [0, 1, 2].map(() => ({ lat: 51.5 + (rnd() - 0.5) * spread, lng: -0.12 + (rnd() - 0.5) * spread * 1.6 }));
  const stops = [...Array(n)].map((_, i) => { const c = rnd() < 0.7 ? cs[Math.floor(rnd() * 3)] : { lat: 51.5 + (rnd() - 0.5) * spread, lng: -0.12 + (rnd() - 0.5) * spread * 1.6 };
    return { id: "s" + i, lat: c.lat + (rnd() - 0.5) * 0.003, lng: c.lng + (rnd() - 0.5) * 0.004, ts: NOW - Math.floor(rnd() * oldMax) * M, postcode: "E1 " + (1 + Math.floor(rnd() * 3)) + "AA" }; });
  const nodes = [{ lat: 51.5, lng: -0.12 }, ...stops]; const sp = 10 + rnd() * 25;
  return { stops, T: nodes.map((a) => nodes.map((b) => (a === b ? 0 : estimateSec(a, b, sp)))) };
}
const kc = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
let same = 0, tot = 0, aborted = 0, worst = 0, ms = 0;
for (let k = 0; k < 150; k++) {
  const n = 8 + (k % 5); const { stops, T } = mk(n, [15, 35, 60][k % 3], 0.05);
  const g = buildGroups(stops, T); const ctx = { T, dl: [0, ...stops.map((s) => s.ts / 1000 + 1800)], ts: [0, ...stops.map((s) => s.ts / 1000)], handle: 120, t0: NOW / 1000, groupOf: [-1, ...g] };
  const t0 = Date.now(); const h = heuristic(n, ctx, 250); const ex = exactSearch(n, ctx, h, 6000); ms = Math.max(ms, Date.now() - t0);
  if (!ex.complete) { aborted++; continue; } tot++;
  if (kc(h.c.key, ex.c.key) === 0) same++; else worst = Math.max(worst, (h.c.l2 - ex.c.l2) / Math.max(1, ex.c.l2));
}
console.log("n=8..12, lateness-heavy mix: heuristic == exact in", same, "/", tot, "| exact timeouts", aborted, "| worst relative l2 gap", (worst * 100).toFixed(2) + "%", "| slowest cell", ms, "ms");
// timing of the production path
for (const n of [10, 12, 16, 25]) { const { stops, T } = mk(n, 40, 0.06); const t = Date.now(); const p = planRoute(stops, T, { now: NOW, limitMin: 30, handleMin: 2 }); console.log("planRoute n=" + n, Date.now() - t, "ms", p.method); }
