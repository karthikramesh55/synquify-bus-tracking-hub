# Synquify — Privacy-First Anonymous Live Transit Check-Ins

Synquify is a minimalistic, mobile-friendly crowdsourced bus and transit check-in web application (preconfigured for **Coimbatore**). Commuters can view live bus reports on an interactive OpenStreetMap/Leaflet map and submit anonymous one-tap check-ins without accounts, tracking, or personal data.

---

## How Privacy Is Enforced

Synquify enforces privacy structurally across the UI, API, and PostgreSQL schema:

1. **Zero PII & Zero Accounts**
   - No login, signup, email, phone number, name, cookies, or device fingerprinting anywhere in the stack.
   - The `checkins` PostgreSQL table (`lib/db/src/schema/checkins.ts`) contains no user ID, IP, session, or hash columns.

2. **Coordinate Grid Snapping (~50–100m Location Fuzzing)**
   - Before any check-in is persisted or returned, `fuzzCoordinates()` in `artifacts/api-server/src/lib/privacy.ts` snaps both latitude and longitude to **3 decimal places** (`Math.round(coord * 1000) / 1000`).
   - Exact home, workplace, or standing locations are discarded immediately and never stored.
   - Browser GPS is strictly on-demand (single `getCurrentPosition` read only when the commuter taps the location button; never background tracking).

3. **Ephemeral Daily-Rotating HMAC-SHA256 Rate Limiting**
   - Spam prevention uses an in-memory `HMAC-SHA256(clientIp, dailyRandomSalt)` hash in `artifacts/api-server/src/lib/privacy.ts`.
   - The 32-byte random salt rotates automatically at UTC midnight and wipes all prior-day buckets from memory.
   - Raw IPs and hashes are never logged, written to disk, or stored in PostgreSQL.

4. **Automatic Short Data Retention (50-Minute TTL)**
   - Every check-in receives an `expires_at` timestamp 50 minutes after creation.
   - Expired rows and community-flagged rows (`outdated_votes >= 3`) are purged from PostgreSQL so long-term movement histories never exist.

5. **No Free-Text Input**
   - All check-in fields (`route`, `status`, `crowdLevel`, `direction`) are strictly validated against predefined allowlists and OpenAPI/Zod enums so commuters cannot accidentally submit personal information.

---

## Customizing City Center & Route List

All geographic and route defaults live in a single file:

`artifacts/api-server/src/lib/transit-config.ts`

1. **Change the city center and bounding box:**
   Update `CITY_CONFIG.name`, `CITY_CONFIG.centerLat`, `CITY_CONFIG.centerLng`, and `CITY_CONFIG.bounds` (latitude/longitude min/max for your metro area).
2. **Customize the bus routes:**
   Replace the entries in `PREDEFINED_ROUTES` with your city's route codes, display names, and corridors. The frontend route picker and `/routes` directory fetch this list dynamically from `GET /api/routes`.
3. **Customize neighborhood labels:**
   Update `CITY_LANDMARKS` with major hubs/neighborhoods in your city so fuzzed coordinates automatically map to familiar area names.
4. **Adjust retention or moderation thresholds:**
   Modify `CITY_CONFIG.ttlMinutes` (default `50`) or `CITY_CONFIG.outdatedThreshold` (default `3`).

---

## API Endpoints

- `GET /api/checkins` — Active, non-expired, fuzzed check-ins (supports optional `?route=` and `?status=` query filters).
- `POST /api/checkins` — Validates predefined inputs, fuzzes coordinates, checks ephemeral HMAC rate limit, and stores check-in with `expires_at`.
- `POST /api/checkins/:id/expire` — Increments community outdated votes and deletes the check-in once the threshold is reached.
- `GET /api/routes` — Returns predefined routes with live active counts and 10-minute confidence pulse.
- `GET /api/summary` — Returns anonymous city-wide aggregates and privacy configuration parameters.
