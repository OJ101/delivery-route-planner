
import puppeteer from "puppeteer-core";
const base = process.argv[2]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (m, p, b) => (await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json();
const pc = async (q) => { const r = (await (await fetch("https://api.postcodes.io/postcodes/" + q)).json()).result; return { lat: r.latitude, lng: r.longitude, postcode: r.postcode }; };
const clear = async () => { for (const o of (await api("GET", "/api/orders")).orders) await api("DELETE", "/api/orders/" + o.id); };
await clear(); await api("POST", "/api/base-reset");
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"], protocolTimeout: 60000 });
const p = await browser.newPage(); await p.setViewport({ width: 420, height: 900, isMobile: true });
p.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await p.goto(base + "/", { waitUntil: "networkidle2" }); await sleep(4000);
const M = 60000, now = () => Date.now();
async function show(tag) {
  await sleep(3500);
  console.log("== " + tag);
  console.log("  " + await p.$eval("#startfrom", (e) => e.textContent));
  console.log("  banner: " + await p.$eval("#banner", (e) => e.textContent));
  console.log("  " + await p.$eval("#src", (e) => e.textContent));
  const rows = await p.$$eval("#stops .stop", (a) => a.map((e) => e.className.replace("stop ", "") + " | " + e.innerText.replace(/\s+/g, " ").replace(/🧭 Go.*$/, "")));
  rows.forEach((r) => console.log("  " + r));
}
// driver delivered a drop at PL1 2HJ, so current position is there
const last = await pc("PL12HJ");
await api("POST", "/api/base", { ...(await pc("PL11LA")), label: "PL1 1LA" });
let r = await api("POST", "/api/orders", { ...last, postcode: "PL1 2HJ", note: "lastdrop", ts: now() - 50 * M });
await api("PATCH", "/api/orders/" + r.added, { delivered: true });
// old order, logged 24 min ago, ~3.5 km away
const old = await pc("PL1 2AA");
await api("POST", "/api/orders", { ...old, postcode: old.postcode, note: "OLD-24min", ts: now() - 24 * M });
await show("old order (24 min) only");
// new order close to the driver's current position, logged now
const near = await pc("PL46AP");
await api("POST", "/api/orders", { ...near, postcode: near.postcode, note: "NEW-close", ts: now() });
await show("OJ's case: old 24 min + new close to current position");
await p.screenshot({ path: "/workspace/delivery-planner/rank-case.png", fullPage: true });
// timestamp check: add without ts -> server time
const before = now(); const t = await api("POST", "/api/orders", { ...(await pc("PL47NF")), postcode: "PL7 4NF", note: "serverts" });
const o = t.orders.find((x) => x.note === "serverts");
console.log("server timestamp on add: ts-before =", o.ts - before, "ms, ts-created =", o.ts - o.created, "ms");
await clear();
await browser.close();
