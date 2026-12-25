# Synquify - Your favorite open-source desi bus route tracker

**Synquify** is for everyone who has stood at a bus stop, leaned into the road, and got excited about a water tanker. It's a minimalistic, read-only, privacy-first web app that tracks buses live and finds you a bus route across Indian cities and states, using open transit feeds published through [reclaim.city](https://maps.reclaim.city).

No login. No OTP. No sofa sale banner. Just buses.

---

## Where it works

| City / region | Operator | Live GPS | Stop-by-stop progress |
| :--- | :--- | :--- | :--- |
| Chennai | MTC | Yes | Yes |
| Bengaluru | BMTC | Yes | Yes |
| Delhi | DTC & Cluster | Yes | Yes |
| Mumbai | BEST & MMR | Yes | Yes |
| Ahmedabad | AMTS | Yes | Yes |
| Telangana (including Hyderabad) | TGSRTC | Yes | Yes |
| Andhra Pradesh | APSRTC | Yes | Yes |
| Chandigarh | CTU Tricity | Yes | Yes |

Feeds have moods, and availability changes over time. For Ahmedabad, Telangana, Andhra Pradesh and Chandigarh, a feed more than 15 minutes old is not shown as live, because a bus from the past can't pick you up.

---

## The cool stuff

### Live map (`/`)
- **Search by route, bus ID or stop name.** Only the buses you asked for show up. No crowd, unlike the bus itself.
- **Buses that actually move.** They bounce along their road path. For Ahmedabad, Telangana, Andhra Pradesh and Chandigarh, movement between GPS reports is **estimated** from speed and route shape.
- **Stop-by-stop progress.** A stop is ticked off when the bus icon reaches it, with estimated minutes and IST time for what's ahead, where stop data exists.
- **Share this bus.** Send a link to the exact bus. Far more honest than "5 minutes, bro".
- **Remembers your city** once you pick it, saved only in your browser.
- **Filters and a thumb-friendly bottom sheet** for phones, tested by the laws of one-handed commuting.

### Find your optimal bus route
- Pick where you are and where you're headed, leave now or later.
- Choose **Least time** (you're late) or **Fewest transfers** (you're tired).
- Transfer options appear only when every bus leg has a live GPS bus. No ghost buses.
- Track a leg's live bus, then hop back to your results.

### Routes (`/routes`)
- Browse active routes by live bus count, or search by route number or stop.

### Home screen
- Use your browser's "Add to Home screen" and Synquify gets its own icon. It deserves a spot next to your food delivery apps.

### Service hours notices
- A heads-up on when city buses have usually stopped and restarted, so you don't wait for a bus that's asleep.
- **These hours are approximate estimates, not official timetables.** No notice is shown for the Telangana and Andhra Pradesh state networks, or where hours are not defined.

### About (`/about`)
- The story, a plain-English privacy note, and credits for every live feed. `/privacy` redirects here.

---

## Privacy (the boring part we take seriously)

- No accounts, no ad trackers, no analytics cookies.
- Synquify never asks for your device location. Your secret pani puri stop stays secret.
- The hosting platform may set a technical `GAESA` cookie to route requests.
- Your searches are sent to the Synquify server, which uses reclaim.city data to answer them. Map tiles and road geometry come from third-party services.

---

## Under the bonnet

A **pnpm TypeScript monorepo**:

- `artifacts/synquify`: React, Vite, Tailwind CSS and Leaflet frontend
- `artifacts/api-server`: Express 5 API with caching and per-visitor request limits
- `artifacts/api-server/src/lib/gtfs-static.ts`: route names and stop-list fallback from static GTFS files
- `lib/api-spec`: OpenAPI contract and Orval codegen for `lib/api-client-react` and `lib/api-zod`

## API endpoints

All take `?city=` where relevant (`chennai`, `bengaluru`, `delhi`, `mumbai`, `ahmedabad`, `telangana`, `andhra`, `chandigarh`).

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

**Made with ❤️ by [karthikramesh55](https://github.com/karthikramesh55)**
