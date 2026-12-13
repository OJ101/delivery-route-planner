# Delivery route planner

Private, link-only delivery route planner (Cloudflare Worker + SQLite Durable Object, live shared orders over WebSocket).

- `src/worker.js` – Worker and Durable Object: shared orders, base, "Back to base", current start = last delivered drop, anonymous daily stats.
- `src/client.html` – single-page app (Google Maps when a key is configured, keyless fallback otherwise).
- `src/optimiser.mjs` – route ranking (wait-based cost, 30-min target, 40-min outer limit, on-the-way fairness rule).
- `build.mjs` – `node build.mjs` produces `bundle/worker.js`.
- `test/` – node tests.

## Stats

`stats/daily.csv` is updated once a day by the Worker. It holds only anonymous daily totals: date, number of orders, number delivered, average wait (minutes) and orders per hour (UK time, h00–h23). No postcodes, addresses or order details are stored in this repository.

The deployed site's private link and API keys are not part of this repository.
