
import { JSDOM, VirtualConsole } from "jsdom";
const url = process.argv[2] + "/";
const html = await (await fetch(url)).text();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const vc = new VirtualConsole(); vc.on("jsdomError", (e) => log.push("JSDOMERR " + e.message)); vc.on("error", (...a) => log.push("ERR " + a.join(" "))); vc.on("warn", (...a) => log.push("WARN " + a.join(" ")));
const calls = { matrix: 0, routes: 0, dirs: 0, markers: 0, sugg: 0 };
const dom = new JSDOM(html, { url, runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
  w.confirm = () => true;
  w.fetch = async (u, o) => {
    u = String(u);
    if (u.endsWith("/config")) return new Response(JSON.stringify({ gmapsKey: "FAKEKEY" }));
    if (u.includes("computeRouteMatrix")) { calls.matrix++;
      const b = JSON.parse(o.body); const ll = (x) => x.waypoint.location.latLng; const out = [];
      b.origins.forEach((a, i) => b.destinations.forEach((c, j) => { const e = { duration: (300 + 60 * (i + j)) + "s", condition: "ROUTE_EXISTS" }; if (i) e.originIndex = i; if (j) e.destinationIndex = j; out.push(e); }));
      if (o.headers["X-Goog-Api-Key"] !== "FAKEKEY") throw new Error("no key header");
      return new Response(JSON.stringify(out)); }
    if (u.includes("computeRoutes")) { calls.routes++; return new Response(JSON.stringify({ routes: [{ polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" } }] })); }
    return fetch(new URL(u, url), o);
  };
  // fake google
  class LL { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } }
  w.google = { maps: {
    Map: class { constructor() {} setCenter() {} setZoom() {} fitBounds() {} },
    Marker: class { constructor() { calls.markers++; } setMap() {} },
    Polyline: class { constructor() {} setMap() {} },
    LatLngBounds: class { extend() {} },
    SymbolPath: { CIRCLE: 0 }, TravelMode: { DRIVING: "DRIVING" },
    DirectionsRenderer: class { setMap() {} setDirections() { calls.dirs++; } },
    DirectionsService: class { route(r, cb) { calls.dirReq = r; cb(null, "REQUEST_DENIED"); } },
    Geocoder: class { async geocode() { return { results: [] }; } },
    geometry: { encoding: { decodePath: () => [{ lat: 38.5, lng: -120.2 }] } },
    importLibrary: async () => ({ AutocompleteSessionToken: class {}, AutocompleteSuggestion: { fetchAutocompleteSuggestions: async (req) => { calls.sugg++; calls.suggReq = req;
      return { suggestions: [{ placePrediction: { text: { toString: () => "10 Downing Street, London, UK" }, toPlace: () => ({ fetchFields: async () => {}, location: new LL(51.5034, -0.1276), formattedAddress: "10 Downing St, London SW1A 2AA, UK", addressComponents: [{ types: ["postal_code"], longText: "SW1A 2AA" }] }) } }] }; } } }),
  } };
} });
const w = dom.window, d = w.document;
await sleep(1200); w.__gmReady(); await sleep(500);
const input = (id, v) => { d.getElementById(id).value = v; };
input("base", "WC2N 5DU"); d.getElementById("setbase").click(); await sleep(2500);
// address via autocomplete
input("pc", "10 downing"); d.getElementById("pc").dispatchEvent(new w.Event("input")); await sleep(900);
console.log("suggestions shown:", d.querySelectorAll("#sugg li").length, JSON.stringify(calls.suggReq && { region: calls.suggReq.includedRegionCodes, bias: !!calls.suggReq.locationBias }));
d.querySelector("#sugg li").click(); d.getElementById("add").click(); await sleep(3000);
input("pc", "E1 6AN"); d.getElementById("add").click(); await sleep(3500);
console.log("msg:", d.getElementById("msg").textContent);
console.log("stops:", [...d.querySelectorAll(".stop .t")].map((e) => e.textContent).join(" | "));
console.log("src:", d.getElementById("src").textContent);
console.log("calls:", JSON.stringify(calls), "dir waypoints:", calls.dirReq && calls.dirReq.waypoints.length, "iframe present:", !!d.querySelector("#map iframe"));
for (let n = 0; n < 5; n++) { const b = d.querySelector("[data-del]"); if (!b) break; b.click(); await sleep(700); }
console.log("remaining:", d.querySelectorAll(".stop").length, "log:", log.slice(0, 6));
w.close(); process.exit(0);
