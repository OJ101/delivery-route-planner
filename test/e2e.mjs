
// Usage: node test/e2e.mjs https://host/s/TOKEN
import assert from "node:assert";
const base = process.argv[2].replace(/\/$/, "");
const host = new URL(base).origin;
const wsUrl = base.replace(/^http/, "ws") + "/ws";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = await fetch(host + "/"); assert.equal(root.status, 404); console.log("root 404 ok");
assert.equal((await fetch(host + "/s/wrong/")).status, 404); assert.equal((await fetch(host + "/s/wrong/api/orders")).status, 404); console.log("wrong path 404 ok");
const page = await fetch(base + "/"); const html = await page.text();
console.log("page", page.status, html.length, "x-robots:", page.headers.get("x-robots-tag"), "noindex meta:", html.includes('name="robots"'));
const client = (name) => new Promise((resolve) => { const ws = new WebSocket(wsUrl); const c = { name, ws, msgs: [], last: null };
  ws.onmessage = (e) => { if (e.data === "pong") return; const m = JSON.parse(e.data); c.msgs.push(m); c.last = m; }; ws.onopen = () => resolve(c); });
const A = await client("A"); await sleep(500); console.log("A viewers", A.last.viewers);
const B = await client("B"); await sleep(700);
console.log("viewers A/B:", A.last.viewers, B.last.viewers); assert.equal(A.last.viewers, 2); assert.equal(B.last.viewers, 2);
const base0 = A.last.orders.length;
const post = await fetch(base + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postcode: "sw1a 1aa", label: "e2e test", note: "TEST", lat: 51.501, lng: -0.1416, ts: Date.now() - 5 * 60000 }) });
const pj = await post.json(); assert.equal(post.status, 200); const id = pj.added; console.log("added", id);
await sleep(600);
assert.equal(A.last.orders.length, base0 + 1); assert.equal(B.last.orders.length, base0 + 1); console.log("both clients saw add");
await fetch(base + "/api/orders/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delivered: true }) }); await sleep(500);
assert.equal(B.last.orders.find((o) => o.id === id).delivered, true); console.log("B saw delivered");
await fetch(base + "/api/orders/" + id, { method: "DELETE" }); await sleep(500);
assert.equal(A.last.orders.length, base0); assert.equal(B.last.orders.length, base0); console.log("both saw delete");
const bad = await fetch(base + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lat: 0, lng: 0 }) }); assert.equal(bad.status, 400); console.log("validation ok");
B.ws.close(); await sleep(800); console.log("after B closed, A viewers", A.last.viewers); assert.equal(A.last.viewers, 1);
A.ws.send("ping"); await sleep(300);
A.ws.close();
// CORS-from-browser: third-party APIs allow cross-origin?
for (const u of ["https://api.postcodes.io/postcodes/SW1A1AA", "https://router.project-osrm.org/table/v1/driving/-0.1276,51.5034;-0.1419,51.5014?annotations=duration"]) {
  const r = await fetch(u, { headers: { Origin: host } }); console.log(u.slice(0, 40), r.status, "ACAO:", r.headers.get("access-control-allow-origin"));
}
console.log("E2E OK");
