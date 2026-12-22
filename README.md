# Synquify — Your favorite open-source desi bus route tracker

**Synquify** is a minimalistic, read-only, privacy-first live bus tracking and optimal route-finding web application built on open real-time GTFS-RT transit feeds across major Indian cities.

---

## Currently Supported Cities

| City | Transit Operator | Feed Type |
| :--- | :--- | :--- |
| **Chennai** | MTC | Open GTFS-RT Live GPS |
| **Bengaluru** | BMTC | Open GTFS-RT Live GPS |
| **Delhi** | DTC & Cluster | Open GTFS-RT Live GPS |
| **Mumbai** | BEST & MMR | Open GTFS-RT Live GPS |
| **Pune** | PMPML | Open GTFS-RT Live GPS |
| **Ahmedabad** | AMTS | Open GTFS-RT Live GPS |

---

## Key Features

### 1. Search-First Live Map (`/`)
- **Zero default clutter**: Opens on a clean monochrome OpenStreetMap/Leaflet canvas with an instruction overlay prompting you to search for a route, bus ID, or bus stop — displaying only the live buses serving your selection.
- **Unified City + Search Bar & Filters**: Switch cities, search routes/buses/stops city-wide with live autocomplete, and filter by route, vehicle status (**All / Moving / Stopped**), or live GPS motion inside a compact **Filters** popover.
- **Smooth Road-Snapped 60fps Bus Motion**: Live bus markers glide smoothly along real street-snapped GTFS tracks using server UTC timestamps, with pause-on-hover telemetry cards (route, vehicle ID, heading, speed, GPS fix freshness, and accessibility info).

### 2. Optimal Bus Route Finder (**Find your optimal bus route**)
- **Source → Destination Stop Routing**: Enter any source and destination bus stop with live autocomplete (plus one-click swap) to rank the fastest bus routes by total travel time and fewest transfers.
- **Real Road-Following Route Tracing**: Draws actual OpenStreetMap road geometry (via OSRM) for every bus leg and dotted street paths for walking segments, along with intermediate stop markers and tooltips.
- **Corresponding Live Buses**: Automatically attaches and displays the active live buses currently operating each recommended leg (including same-stretch fallback routes), with one-click **Track Bus** focus.
- **Departure Time & Late-Night Fallback**: Supports an optional `HH:MM` IST departure time selector and automatically falls back to the next daytime schedule (08:00 IST) with a clear notice when no buses are running at late-night hours.

### 3. Live Bus Journey & Stop Progress
- Clicking any live bus highlights the bus and its full road-snapped route in green (solid green for covered stops, dashed green for upcoming stops) and opens a detail pane with ordered stops, ETAs, journey progress bar, and vehicle attributes (service tier, AC, electric, low-floor).

### 4. Live Routes Directory (`/routes`)
- Browse active routes ranked by live vehicle count, moving/stopped breakdown, and freshest GPS ping, or search by route number or bus stop name to jump straight onto the live map.

### 5. Privacy-First, Read-Only Design (`/privacy`)
- **Zero accounts, zero login, zero tracking**: No cookies, analytics trackers, user profiles, or personal location storage.
- **Strictly read-only**: Consumes public GTFS-RT transit feeds without collecting commuter data.

---

## Architecture & Stack

Synquify is organized as a **pnpm TypeScript monorepo**:

- `artifacts/synquify` — React + Vite + Tailwind CSS + Leaflet frontend (Inter & JetBrains Mono monochrome UI)
- `artifacts/api-server` — Express 5 API server with gzip compression, stale-while-revalidate caching, bounded LRU caches, rate limiting, and OpenAPI/Zod validation
- `lib/api-spec` — OpenAPI 3.1 contract + Orval codegen for typed React Query hooks (`lib/api-client-react`) and Zod schemas (`lib/api-zod`)

---

## API Endpoints

- `GET /api/live/cities` — Lists all supported live-feed cities and default map viewports.
- `GET /api/live/buses` — Live route-tracked bus positions (supports `?city=`, comma-separated `?route=`, `?q=`, `?status=`, and viewport bounds).
- `GET /api/live/routes` — Active routes for a city ranked by live bus count and freshness.
- `GET /api/live/bus-journey` — Ordered stops, covered/remaining progress, vehicle attributes, and road-snapped `routePath` for a selected bus.
- `GET /api/live/stops` — Autocomplete search for transit stops within a city.
- `GET /api/live/stop-buses` — Live routes and approaching buses serving a selected stop.
- `GET /api/live/plan-trip` — Fastest source-to-destination bus routes (`?city=`, `?from=`, `?to=`, optional `?time=HH:MM`) with road-snapped paths, live buses, and automatic daytime fallback.

---

## Local Development

```bash
# Install dependencies
pnpm install

# Regenerate typed API client & Zod schemas from OpenAPI spec
pnpm --filter @workspace/api-spec run codegen

# Typecheck the entire monorepo
pnpm run typecheck

# Run API server and web app
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/synquify run dev
```

---

*Synquify - Your favorite open-source desi bus route tracker | Made with ❤️ by [karthikramesh55](https://github.com/karthikramesh55) | 6 city feeds supported so far | More city feeds coming soon*
