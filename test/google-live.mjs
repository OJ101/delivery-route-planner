
import puppeteer from "puppeteer-core";
const base = process.argv[2];
const url = base + "/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const redact = (s) => String(s).replace(/AIza[\w-]+/g, "KEY").replace(/key=[^&"\s]+/g, "key=KEY");
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
await page.setViewport({ width: 420, height: 900, isMobile: true });
const logs = [], net = [];
page.on("console", (m) => logs.push(m.type() + ": " + redact(m.text()).slice(0, 300)));
page.on("pageerror", (e) => logs.push("pageerror: " + redact(e.message)));
page.on("response", async (r) => {
  const u = r.url();
  if (/googleapis|maps\.google|gstatic\.com\/maps/.test(u)) {
    let body = "";
    if (r.status() >= 400 || /routes\.googleapis/.test(u)) { try { body = redact(await r.text()).slice(0, 400); } catch (e) {} }
    net.push(r.status() + " " + redact(u).slice(0, 110) + (body ? " BODY: " + body : ""));
  }
});
await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
await sleep(6000);
console.log("google loaded:", await page.evaluate(() => !!(window.google && google.maps && google.maps.Map)));
console.log("live:", await page.$eval("#livet", (e) => e.textContent));
async function add(pc, note) {
  await page.$eval("#pc", (e, v) => { e.value = v; }, pc);
  await page.$eval("#note", (e, v) => { e.value = v; }, note);
  await page.click("#add"); await sleep(4000);
  console.log("add", pc, "->", await page.$eval("#msg", (e) => e.textContent));
}
await page.$eval("#base", (e) => { e.value = "WC2N 5DU"; }); await page.click("#setbase"); await sleep(3000);
await add("SW1A 1AA", "TEST"); await add("E1 6AN", "TEST"); await add("N1 9GU", "TEST");
await sleep(5000);
console.log("src:", await page.$eval("#src", (e) => e.textContent));
console.log("banner:", await page.$eval("#banner", (e) => e.textContent));
console.log("stops:", await page.$$eval(".stop .t", (a) => a.map((e) => e.textContent).join(" | ")));
console.log("map state:", JSON.stringify(await page.evaluate(() => {
  const el = document.getElementById("map");
  return { iframe: !!el.querySelector("iframe"), gmStyle: !!el.querySelector(".gm-style"), gmImgs: el.querySelectorAll("img").length, tiles: el.querySelectorAll(".gm-style img[src*='googleapis'], .gm-style canvas").length,
    polylines: el.querySelectorAll("svg path, canvas").length, canvases: el.querySelectorAll("canvas").length };
})));
await page.screenshot({ path: "/workspace/delivery-planner/google-live.png", fullPage: true });
// autocomplete
await page.click("#pc"); await page.type("#pc", "10 Downing Str", { delay: 80 }); await sleep(3500);
console.log("suggestions:", await page.$$eval("#sugg li", (a) => a.map((e) => e.textContent)));
await page.$eval("#pc", (e) => { e.value = ""; });
console.log("NET:\n" + net.join("\n"));
console.log("LOGS:\n" + logs.join("\n"));
await browser.close();
