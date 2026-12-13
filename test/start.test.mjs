import { currentStart, legUrl, mapsLegs, planRoute, estimateSec } from "../src/optimiser.mjs";
import assert from "node:assert";
const base = { lat: 51.5072, lng: -0.1283, label: "WC2N 5DU" };
const A = { id: "A", lat: 51.50, lng: -0.14, postcode: "SW1A 1AA", delivered: true, deliveredAt: 1000, created: 1 };
const B = { id: "B", lat: 51.52, lng: -0.08, postcode: "E1 6AN", delivered: true, deliveredAt: 2000, created: 2 };
// 1. start moves to last delivered drop
let s = currentStart([A, B, { id: "C", delivered: false }], { resetAt: 0 }, base);
assert.equal(s.id, "B"); assert.equal(s.kind, "last"); console.log("1. start = last delivered drop:", s.label);
// nothing delivered -> base
assert.equal(currentStart([{ id: "C", delivered: false }], { resetAt: 0 }, base).kind, "base");
// 2. undo of last delivered falls back to previous delivered, then base
let Bu = { ...B, delivered: false, deliveredAt: null };
s = currentStart([A, Bu], { resetAt: 0 }, base); assert.equal(s.id, "A"); console.log("2. undo B -> falls back to", s.label);
s = currentStart([{ ...A, delivered: false }, Bu], { resetAt: 0 }, base); assert.equal(s.kind, "base"); console.log("   undo both -> base");
// removing delivered order also falls back (it simply disappears from the list)
assert.equal(currentStart([A], { resetAt: 0 }, base).id, "A");
// 3. base reset: ignore deliveries made before the reset; a later delivery takes over again
s = currentStart([A, B], { resetAt: 2500 }, base); assert.equal(s.kind, "base"); console.log("3. back-at-base reset -> base");
s = currentStart([A, B, { id: "D", lat: 51.53, lng: -0.1, postcode: "N1 9GU", delivered: true, deliveredAt: 3000 }], { resetAt: 2500 }, base); assert.equal(s.id, "D"); console.log("   delivery after reset ->", s.label);
// 4. Go links chain from previous stop
const stops = [{ lat: 51.50, lng: -0.14 }, { lat: 51.52, lng: -0.08 }, { lat: 51.53, lng: -0.10 }];
const st = currentStart([A, B], { resetAt: 0 }, base);
const urls = stops.map((p, k) => legUrl(k === 0 ? st : stops[k - 1], p));
const org = (u) => decodeURIComponent(new URL(u).searchParams.get("origin") || ""), dst = (u) => decodeURIComponent(new URL(u).searchParams.get("destination"));
const ll = (p) => p.lat.toFixed(6) + "," + p.lng.toFixed(6);
assert.equal(org(urls[0]), ll(B)); assert.equal(dst(urls[0]), ll(stops[0]));
assert.equal(org(urls[1]), ll(stops[0])); assert.equal(org(urls[2]), ll(stops[1]));
assert.ok(!urls.some((u) => org(u) === ll(base)));
console.log("4. Go links: stop1 from", org(urls[0]), "(last drop B), stop2 from", org(urls[1]), ", stop3 from", org(urls[2]));
const legs = mapsLegs(st, stops); assert.equal(org(legs[0].url), ll(B)); console.log("   big Navigate button origin =", org(legs[0].url));
// 5. optimiser ETAs change with the start point
const active = [{ id: "x", lat: 51.521, lng: -0.081, ts: Date.now(), postcode: "E1 6AA" }];
const eta = (from) => { const nodes = [from, ...active]; const T = nodes.map((a) => nodes.map((b) => a === b ? 0 : estimateSec(a, b, 20))); return planRoute(active, T, { now: Date.now() }).items[0].legSec; };
console.log("5. drive to x from base", Math.round(eta(base)), "s, from last drop B", Math.round(eta(B)), "s"); assert.ok(eta(B) < eta(base));
console.log("ALL OK");
