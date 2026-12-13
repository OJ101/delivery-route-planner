
import { JSDOM } from "jsdom";
const url = process.argv[2] + "/";
const html = await (await fetch(url)).text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const dom = new JSDOM(html, { url, runScripts: "dangerously", pretendToBeVisual: true, beforeParse(w) {
  w.fetch = (u, o) => fetch(new URL(u, url), o); w.confirm = () => true; w.prompt = () => null;
  w.addEventListener("error", (e) => errors.push(e.message));
  w.console.error = (...a) => errors.push(a.join(" "));
} });
const w = dom.window, d = w.document;
await sleep(2500);
console.log("live indicator:", d.getElementById("livet").textContent);
async function add(pc, note) { d.getElementById("pc").value = pc; d.getElementById("note").value = note; d.getElementById("add").click(); await sleep(3500); console.log("msg:", d.getElementById("msg").textContent); }
await add("SW1A 1AA", "Palace test"); await add("SW1A 2AA", "No10 test"); await add("E1 6AN", "Brick Lane test"); await add("ZZ99 9ZZ", "bad");
d.getElementById("base").value = "WC2N 5DU"; d.getElementById("setbase").click(); await sleep(3500);
console.log("start:", d.getElementById("startinfo").textContent);
console.log("banner:", d.getElementById("banner").textContent);
console.log("stops:", [...d.querySelectorAll(".stop .t")].map((e) => e.textContent).join(" | "));
console.log("chips:", [...d.querySelectorAll(".stop .chip")].map((e) => e.textContent).join(" | "));
console.log("groups:", d.querySelectorAll(".group").length, "src:", d.getElementById("src").textContent);
console.log("nav:", [...d.querySelectorAll("#nav a")].map((a) => a.href.slice(0, 140)).join("\n      "));
console.log("iframe:", (d.querySelector("#map iframe") || {}).src);
// cleanup: delete orders via UI buttons
d.querySelector("[data-done]").click(); await sleep(1000); console.log("done section hidden?", d.getElementById("donesec").hidden);
for (const b of d.querySelectorAll("[data-del]")) { b.click(); await sleep(400); }
d.getElementById("cleardone").click(); await sleep(1200);
console.log("remaining stops:", d.querySelectorAll(".stop").length, "errors:", errors.slice(0, 5));
w.close(); process.exit(0);
