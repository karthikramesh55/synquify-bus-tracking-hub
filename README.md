# Synquify — Your favorite open-source desi bus route tracker

**Synquify** is a minimalistic, read-only, privacy-first web app for tracking buses live and finding a bus route across Indian cities and states, built on open transit feeds published through [reclaim.city](https://maps.reclaim.city).

---

## Coverage

| City / region | Operator | Live GPS | Stop-by-stop progress |
| :--- | :--- | :--- | :--- |
| Chennai | MTC | Yes | Yes |
| Bengaluru | BMTC | Yes | Yes |
| Delhi | DTC & Cluster | Yes | Yes |
| Mumbai | BEST & MMR | Yes | Yes |
| Pune | PMPML | **Not live** (feed stopped updating on 14 December 2026) | Unavailable while not live |
| Ahmedabad | AMTS | Yes | Yes |
| Telangana (including Hyderabad) | TGSRTC | Yes | Yes |
| Andhra Pradesh | APSRTC | Yes | Yes |
| Odisha | OSRTC | Yes | Limited: many route numbers have no stop list |
| Haryana | Haryana Roadways | Yes | Some routes missing |
| Chandigarh | CTU Tricity | Yes | Yes |
| Gurugram | GMCBL | Yes | Some buses missing |

Feed availability changes over time. A feed that is more than 15 minutes old is not shown as live, for Pune, Ahmedabad and the six state and regional additions.

---

## Features

### Live map (`/`)
- Search by route number, bus ID or stop name. Only the buses matching your selection are shown.
- Filter by vehicle status, and tap a bus for its details.
- Selecting a bus shows its stops, progress, and estimated minutes and IST clock time for upcoming stops, where stop data exists.
- A touch-friendly bottom sheet on phones.

### Find your optimal bus route
- Pick source and destination stops, leave now or at a chosen time.
- Optimize for **Least time** or **Fewest transfers**.
- Transfer options are shown only when every bus leg has a live GPS bus.
- Track the live bus for a leg and return to your results.
- Gurugram planning is computed from the published timetable: direct and one-change trips only, matched by stop name, without walking directions.

### Routes (`/routes`)
- Browse active routes by live bus count, or search by route number or stop.

### Service hours notices
- Live, Routes and the route planner say when city buses have usually stopped and when they usually restart.
- **These hours are approximate estimates, not official timetables.** No notice is shown for the four state networks, or for hours that are not defined.

### About (`/about`)
- What Synquify is, a plain-English privacy note, and credits for every live feed. `/privacy` redirects here.

---

## Privacy

- No accounts, no ad trackers, no analytics cookies.
- Synquify does not ask for your device location.
- The hosting platform may set a technical `GAESA` cookie to route requests.
- Your searches are sent to the Synquify server, which queries reclaim.city to answer them. Map tiles and road geometry come from third-party services.

---

## Architecture

A **pnpm TypeScript monorepo**:

- `artifacts/synquify`: React, Vite, Tailwind CSS and Leaflet frontend
- `artifacts/api-server`: Express 5 API with caching and per-visitor request limits
- `artifacts/api-server/src/lib/gtfs-static.ts`: route names, stop-list fallback and Gurugram support from static GTFS files
- `lib/api-spec`: OpenAPI contract and Orval codegen for `lib/api-client-react` and `lib/api-zod`

## API endpoints

All take `?city=` where relevant (`chennai`, `bengaluru`, `delhi`, `mumbai`, `pune`, `ahmedabad`, `telangana`, `andhra`, `odisha`, `haryana`, `chandigarh`, `gurugram`).

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/live/cities` | Supported cities and map viewports |
| `GET /api/live/buses` | Live bus positions (`route`, `q`, `status`, map bounds) |
| `GET /api/live/routes` | Active routes by live bus count |
| `GET /api/live/bus-journey` | Stops and progress for one bus |
| `GET /api/live/stops` | Stop search |
| `GET /api/live/stop-buses` | Buses serving a stop |
| `GET /api/live/plan-trip` | Route planning (`from`, `to`, optional `time=HH:MM`) |

## Local development

Requires Node.js 24 and pnpm.

```bash
pnpm install
pnpm --filter @workspace/api-spec run codegen
pnpm run typecheck

# API server
PORT=5000 pnpm --filter @workspace/api-server run dev

# Web app (in a second terminal)
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/synquify run dev
```

The web app calls `/api` on its own origin. Replit routes this automatically. Elsewhere, put both behind a reverse proxy or add a Vite proxy for `/api`.

## Credits

Live feeds and timetables come via [reclaim.city](https://maps.reclaim.city), with thanks to it and to the operators listed above. Map data is from OpenStreetMap, and road geometry from OSRM. Data is reproduced as published, so verify important journeys with the operator.

---

*Made with ❤️ by [karthikramesh55](https://github.com/karthikramesh55)*
