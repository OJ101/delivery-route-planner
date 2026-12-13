
import puppeteer from "puppeteer-core";
const base = process.argv[2]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage(); await page.setViewport({ width: 420, height: 900, isMobile: true });
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto(base + "/", { waitUntil: "networkidle2" }); await sleep(4000);
const hhmm = (minAgo) => { const d = new Date(Date.now() - minAgo * 60000); return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }); };
await page.$eval("#base", (e, v) => { e.value = v; }, process.argv[5] || "WC2N 5DU"); await page.click("#setbase"); await sleep(2500);
const orders = JSON.parse(process.argv[3]);
for (const [pc, note, ago] of orders) {
  await page.$eval("#pc", (e, v) => { e.value = v; }, pc); await page.$eval("#note", (e, v) => { e.value = v; }, note);
  await page.$eval("#otime", (e, v) => { e.value = v; }, hhmm(ago)); await page.click("#add"); await sleep(3500);
}
await sleep(4000);
console.log("src:", await page.$eval("#src", (e) => e.textContent));
console.log("banner:", await page.$eval("#banner", (e) => e.textContent));
console.log(await page.$$eval(".stop", (a) => a.map((e) => e.innerText.replace(/\s+/g, " ").replace(/🧭 Go.*$/, "")).join("\n")));
console.log("groups:", await page.$$eval(".group", (a) => a.length));
await page.screenshot({ path: process.argv[4], fullPage: true });
console.log("errors:", errs);
await browser.close();
