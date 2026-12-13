
import fs from "node:fs";
const opt = fs.readFileSync("src/optimiser.mjs", "utf8").replace(/^export /gm, "");
const client = fs.readFileSync("src/client.html", "utf8").replace("/*OPTIMISER*/", () => opt);
const html = client;
const worker = fs.readFileSync("src/worker.js", "utf8").replace("__HTML__", () => JSON.stringify(html));
fs.mkdirSync("bundle", { recursive: true });
fs.writeFileSync("bundle/worker.js", worker);
fs.writeFileSync("bundle/index.html", html);
console.log("built", worker.length, "bytes");
