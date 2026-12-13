
import puppeteer from "puppeteer-core";
const base = process.argv[2]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"], protocolTimeout: 60000 });
const mk = async () => {
  const p = await browser.newPage(); await p.setViewport({ width: 420, height: 900, isMobile: true });
  p.on("pageerror", (e) => console.log("PAGEERROR", e.message)); p.on("dialog", (d) => d.accept());
  await p.evaluateOnNewDocument(() => { // record route lines drawn on the map
    window.__lines = []; window.__live = new Set();
    const t = setInterval(() => {
      if (!window.google || !google.maps || !google.maps.Polyline || google.maps.Polyline.__hooked) return;
      google.maps.Polyline.__hooked = true; clearInterval(t);
      const P = google.maps.Polyline;
      google.maps.Polyline = class extends P { constructor(o) { super(o); window.__lines.push(this); window.__live.add(this); } setMap(m) { if (m) window.__live.add(this); else window.__live.delete(this); return super.setMap(m); } };
    }, 20);
  });
  await p.goto(base + "/", { waitUntil: "networkidle2" }); await sleep(4000); return p;
};
const A = await mk(), B = await mk();
const org = (u) => decodeURIComponent(new URL(u).searchParams.get("origin") || "-");
const dst = (u) => decodeURIComponent(new URL(u).searchParams.get("destination"));
const ll = (o) => o.lat.toFixed(6) + "," + o.lng.toFixed(6);
async function snap(p, tag) {
  await sleep(2500);
  const s = await p.evaluate(() => ({ from: document.getElementById("startfrom").textContent, btn: document.getElementById("backbase").textContent,
    stops: [...document.querySelectorAll("#stops .stop")].map((e) => e.querySelector(".t").textContent + " | " + (e.querySelector(".acts a") || {}).href),
    nav: [...document.querySelectorAll("#nav a")].map((a) => a.href),
    lines: [...window.__live].map((l) => { const a = l.getPath().getArray(); const f = a[0], z = a[a.length - 1]; return a.length + "pts " + f.lat().toFixed(4) + "," + f.lng().toFixed(4) + " -> " + z.lat().toFixed(4) + "," + z.lng().toFixed(4); }) }));
  console.log("-- " + tag + ": " + s.from + "  [button: " + s.btn.trim() + "]");
  for (const x of s.stops) { const [t, h] = x.split(" | "); console.log("   " + t + "  Go: " + org(h) + " -> " + dst(h)); }
  if (s.nav[0]) console.log("   Navigate button: " + org(s.nav[0]) + " -> " + dst(s.nav[0]));
  console.log("   drawn lines on map: " + s.lines.length + " " + JSON.stringify(s.lines));
}
async function add(p, pc, note) { await p.evaluate((v) => { document.getElementById("pc").value = v; }, pc); await p.evaluate((v) => { document.getElementById("note").value = v; }, note); await p.evaluate(() => document.getElementById("add").click()); await sleep(3500); }
const api = async () => (await (await fetch(base + "/api/orders")).json());
async function idOf(note) { return (await api()).orders.find((o) => o.note === note).id; }
async function markDelivered(p, note) { const id = await idOf(note); await p.evaluate((id) => document.querySelector('[data-done="' + id + '"]').click(), id); await sleep(3000); }
await A.evaluate(() => { document.getElementById("base").value = "PL1 1LA"; }); await A.evaluate(() => document.getElementById("setbase").click()); await sleep(3000);
await add(A, "PL4 6AP", "one"); await add(A, "PL1 2HJ", "two"); await add(A, "PL7 4NF", "three");
await snap(A, "nothing delivered yet (expect base)");
await markDelivered(A, "two");
await snap(A, "after delivering 'two' PL1 2HJ (driver)");
await snap(B, "second viewer sees same");
await add(B, "PL1 4PD", "new-while-out");
await snap(A, "new order added while out");
await markDelivered(A, "new-while-out");
await snap(B, "after delivering PL1 4PD");
const id = await idOf("new-while-out"); await B.evaluate((id) => document.querySelector('[data-undo="' + id + '"]').click(), id); await sleep(3000);
await snap(A, "after undoing PL1 4PD (expect back to PL1 2HJ)");
const id2 = await idOf("two"); await fetch(base + "/api/orders/" + id2, { method: "DELETE" }); await sleep(3000);
await snap(A, "after removing delivered PL1 2HJ (expect base)");
await markDelivered(A, "one");
await snap(A, "after delivering 'one' PL4 6AP");
await A.evaluate(() => document.getElementById("backbase").click()); await sleep(3000);
await snap(A, "after 'Back to base'"); await snap(B, "second viewer after reset");
await markDelivered(A, "three");
await snap(B, "delivery after reset (expect PL7 4NF)");
await A.screenshot({ path: "/workspace/delivery-planner/start-from-last-drop.png", fullPage: true });
const st = await api(); console.log("coords:", JSON.stringify([st.base, ...st.orders.map((o) => ({ pc: o.postcode, note: o.note, lat: o.lat, lng: o.lng }))]));
await browser.close();
