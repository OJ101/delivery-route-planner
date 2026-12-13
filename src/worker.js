
import { DurableObject } from "cloudflare:workers";

const HTML = __HTML__;

const SEC_HEADERS = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "origin",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...SEC_HEADERS } });
const notFound = () => new Response("Not found", { status: 404, headers: SEC_HEADERS });

export default {
  async scheduled(event, env, ctx) {
    const stub = env.HUB.get(env.HUB.idFromName("main"));
    ctx.waitUntil(stub.fetch(new Request("https://hub.internal/internal/publish-stats", { method: "POST" })));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const prefix = "/s/" + env.PATH_TOKEN;
    let p = url.pathname;
    if (p !== prefix && !p.startsWith(prefix + "/")) return notFound();
    p = p.slice(prefix.length) || "/";
    if (p === "/") {
      if (req.method !== "GET" && req.method !== "HEAD") return notFound();
      return new Response(HTML, { headers: { "Content-Type": "text/html; charset=utf-8", ...SEC_HEADERS } });
    }
    if (p === "/config") return json({ gmapsKey: env.GOOGLE_MAPS_API_KEY || null });
    if (p === "/ws" || p.startsWith("/api/")) {
      const stub = env.HUB.get(env.HUB.idFromName("main"));
      const r2 = new Request(new URL(p, "https://hub.internal").toString() + url.search, req);
      return stub.fetch(r2);
    }
    return notFound();
  },
};

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, postcode TEXT, label TEXT, note TEXT, lat REAL, lng REAL, ts INTEGER, delivered INTEGER DEFAULT 0, delivered_at INTEGER, created INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
    // anonymous daily statistics: no postcodes, no locations, no notes
    this.sql.exec("CREATE TABLE IF NOT EXISTS stats_added (day TEXT, hour INTEGER, n INTEGER, PRIMARY KEY (day, hour))");
    this.sql.exec("CREATE TABLE IF NOT EXISTS stats_delivered (id TEXT PRIMARY KEY, day TEXT, wait_s REAL)");
    this.env = env;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  orders() {
    this.scrubDelivered();
    const cutoff = Date.now() - 24 * 3600 * 1000;
    this.sql.exec("DELETE FROM orders WHERE delivered = 1 AND delivered_at < ?", cutoff);
    return this.sql.exec("SELECT * FROM orders ORDER BY ts, created").toArray().map((r) => ({
      id: r.id, postcode: r.postcode, label: r.label, note: r.note, lat: r.lat, lng: r.lng, ts: r.ts,
      delivered: !!r.delivered, deliveredAt: r.delivered_at, created: r.created,
    }));
  }
  metaGet(k) { const r = this.sql.exec("SELECT v FROM meta WHERE k = ?", k).toArray(); return r.length ? JSON.parse(r[0].v) : null; }
  metaSet(k, v) { this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v)); }
  viewers() {
    return this.ctx.getWebSockets().filter((w) => w.readyState === 1).length;
  }
  state() {
    return { type: "state", orders: this.orders(), base: this.metaGet("base"), shift: { resetAt: this.metaGet("resetAt") || 0 }, viewers: this.viewers(), serverTime: Date.now() };
  }
  broadcast() {
    const msg = JSON.stringify(this.state());
    for (const w of this.ctx.getWebSockets()) { try { if (w.readyState === 1) w.send(msg); } catch (e) {} }
  }
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify(this.state()));
      this.broadcast(); // update viewer counts for everyone
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (p === "/api/orders" && req.method === "GET") return json(this.state());
    if (p === "/api/orders" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
      const lat = Number(b.lat), lng = Number(b.lng), now = Date.now();
      let ts = Number(b.ts) || now;
      if (!(lat > 34 && lat < 62 && lng > -11 && lng < 3)) return json({ error: "location outside UK" }, 400);
      if (ts > now + 3600000) ts = now;
      if (ts < now - 48 * 3600000) return json({ error: "order time too old" }, 400);
      const id = crypto.randomUUID().slice(0, 12);
      const s = (v, n) => String(v ?? "").slice(0, n);
      this.sql.exec("INSERT INTO orders (id, postcode, label, note, lat, lng, ts, delivered, created) VALUES (?,?,?,?,?,?,?,0,?)",
        id, s(b.postcode, 12).toUpperCase(), s(b.label, 120), s(b.note, 120), lat, lng, Math.round(ts), now);
      this.countAdded(now);
      this.broadcast();
      return json({ ...this.state(), added: id });
    }
    const m = p.match(/^\/api\/orders\/([\w-]+)$/);
    if (m && req.method === "PATCH") {
      let b; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
      const id = m[1], now = Date.now();
      if (typeof b.delivered === "boolean") {
        const row = this.sql.exec("SELECT ts, delivered FROM orders WHERE id = ?", id).toArray()[0];
        this.sql.exec("UPDATE orders SET delivered = ?, delivered_at = ? WHERE id = ?", b.delivered ? 1 : 0, b.delivered ? now : null, id);
        if (row && b.delivered && !row.delivered) {
          this.sql.exec("INSERT OR REPLACE INTO stats_delivered (id, day, wait_s) VALUES (?, ?, ?)", id, londonDay(now), Math.max(0, (now - row.ts) / 1000));
        } else if (!b.delivered) {
          this.sql.exec("DELETE FROM stats_delivered WHERE id = ?", id);
        }
        this.scrubDelivered();
      }
      if (b.ts !== undefined) {
        let ts = Number(b.ts);
        if (ts && ts <= now + 3600000 && ts > now - 48 * 3600000) this.sql.exec("UPDATE orders SET ts = ? WHERE id = ?", Math.round(ts), id);
      }
      this.broadcast();
      return json(this.state());
    }
    if (p === "/api/base" && req.method === "POST") {
      let b; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
      const lat = Number(b.lat), lng = Number(b.lng);
      if (!(lat > 34 && lat < 62 && lng > -11 && lng < 3)) return json({ error: "location outside UK" }, 400);
      this.metaSet("base", { lat, lng, label: String(b.label ?? "").slice(0, 60) });
      this.broadcast();
      return json(this.state());
    }
    if (p === "/api/base-reset" && req.method === "POST") { // driver is back at base: forget delivered drops as the start
      this.metaSet("resetAt", Date.now());
      this.broadcast();
      return json(this.state());
    }
    if (m && req.method === "DELETE") {
      this.sql.exec("DELETE FROM orders WHERE id = ?", m[1]);
      this.scrubDelivered();
      this.broadcast();
      return json(this.state());
    }
    if (p === "/api/clear-delivered" && req.method === "POST") {
      this.sql.exec("DELETE FROM orders WHERE delivered = 1");
      this.broadcast();
      return json(this.state());
    }
    if ((p === "/internal/publish-stats" || p === "/api/publish-stats") && req.method === "POST") {
      return json(await this.publishStats());
    }
    if (p === "/api/stats" && req.method === "GET") return json({ csv: this.statsCsv() });
    return new Response("Not found", { status: 404 });
  }
  countAdded(now) {
    const { day, hour } = londonParts(now);
    this.sql.exec("INSERT INTO stats_added (day, hour, n) VALUES (?, ?, 1) ON CONFLICT(day, hour) DO UPDATE SET n = n + 1", day, hour);
  }
  // wipe postcode/label/note of delivered orders except the most recently delivered one (needed as the next starting point)
  scrubDelivered() {
    const done = this.sql.exec("SELECT id FROM orders WHERE delivered = 1 ORDER BY delivered_at DESC, created DESC").toArray();
    for (const r of done.slice(1)) this.sql.exec("UPDATE orders SET postcode = '', label = '', note = '' WHERE id = ?", r.id);
  }
  statsCsv() {
    const days = new Map();
    const get = (d) => { if (!days.has(d)) days.set(d, { orders: 0, hours: Array(24).fill(0), waits: [] }); return days.get(d); };
    for (const r of this.sql.exec("SELECT day, hour, n FROM stats_added").toArray()) { const d = get(r.day); d.orders += r.n; d.hours[r.hour] += r.n; }
    for (const r of this.sql.exec("SELECT day, wait_s FROM stats_delivered").toArray()) get(r.day).waits.push(r.wait_s);
    const head = "date,orders,delivered,avg_wait_min," + [...Array(24).keys()].map((h) => "h" + String(h).padStart(2, "0")).join(",");
    const lines = [...days.keys()].sort().map((day) => {
      const d = days.get(day);
      const avg = d.waits.length ? (d.waits.reduce((a, b) => a + b, 0) / d.waits.length / 60).toFixed(1) : "";
      return [day, d.orders, d.waits.length, avg, ...d.hours].join(",");
    });
    return [head, ...lines].join("\n") + "\n";
  }
  backfillStats() {
    if (this.metaGet("statsBackfilled")) return;
    const have = this.sql.exec("SELECT COUNT(*) AS n FROM stats_added").toArray()[0].n;
    if (!have) {
      for (const o of this.sql.exec("SELECT id, ts, delivered, delivered_at FROM orders").toArray()) {
        this.countAdded(o.ts);
        if (o.delivered && o.delivered_at) this.sql.exec("INSERT OR REPLACE INTO stats_delivered (id, day, wait_s) VALUES (?, ?, ?)", o.id, londonDay(o.delivered_at), Math.max(0, (o.delivered_at - o.ts) / 1000));
      }
    }
    this.metaSet("statsBackfilled", true);
  }
  async publishStats() {
    this.backfillStats();
    const env = this.env;
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return { ok: false, reason: "github not configured" };
    const csv = this.statsCsv();
    const url = "https://api.github.com/repos/" + env.GITHUB_REPO + "/contents/stats/daily.csv";
    const headers = { Authorization: "Bearer " + env.GITHUB_TOKEN, "User-Agent": "delivery-planner", Accept: "application/vnd.github+json" };
    const cur = await fetch(url, { headers });
    let sha;
    if (cur.ok) { const j = await cur.json(); sha = j.sha; if (decodeURIComponent(escape(atob(j.content.replace(/\s/g, "")))) === csv) return { ok: true, unchanged: true }; }
    const body = { message: "Update daily delivery stats", content: btoa(unescape(encodeURIComponent(csv))), branch: "main" };
    if (sha) body.sha = sha;
    const put = await fetch(url, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: put.ok, status: put.status };
  }
  webSocketMessage(ws, msg) { /* ping/pong handled by auto-response; clients mutate via REST */ }
  webSocketClose(ws, code) { try { ws.close(code); } catch (e) {} this.broadcast(); }
  webSocketError(ws) { try { ws.close(); } catch (e) {} this.broadcast(); }
}

function londonParts(ms) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const g = (t) => f.find((x) => x.type === t).value;
  return { day: g("year") + "-" + g("month") + "-" + g("day"), hour: Number(g("hour")) % 24 };
}
function londonDay(ms) { return londonParts(ms).day; }
