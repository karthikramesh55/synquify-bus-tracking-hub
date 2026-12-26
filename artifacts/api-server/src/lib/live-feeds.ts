import { logger } from "./logger";
import { attachPathTracks } from "./path-tracks";
import { getGtfsRoute, getGtfsRouteNames, getGtfsStops, type GtfsStop } from "./gtfs-static";

/**
 * Open Real-Time GTFS-Realtime Live Bus Feed Integration.
 *
 * Uses Reclaim City's open, no-API-key feeds (https://maps.reclaim.city):
 * - Primary (`hasLiveNow: true`): `/{slug}/live/now.json` which provides exact
 *   route-snapped positions (`kind === "r"`) plus `ahead` offsets every 5 seconds
 *   along the bus's real GTFS road-following route geometry.
 * - Fallback (`hasLiveNow: false`): `/{slug}/rt/vehicle_positions.json` GTFS-RT
 *   vehicle positions.
 */

export interface LiveCityConfig {
  id: string;
  slug: string;
  name: string;
  operator: string;
  state: string;
  centerLat: number;
  centerLng: number;
  defaultZoom: number;
  feedProvider: string;
  hasLiveNow: boolean;
}

export const LIVE_CITIES: readonly LiveCityConfig[] = [
  {
    id: "chennai",
    slug: "mapsv2",
    name: "Chennai",
    operator: "MTC",
    state: "Tamil Nadu",
    centerLat: 13.0604,
    centerLng: 80.2496,
    defaultZoom: 13,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: true,
  },
  {
    id: "bengaluru",
    slug: "bengaluru",
    name: "Bengaluru",
    operator: "BMTC",
    state: "Karnataka",
    centerLat: 12.9716,
    centerLng: 77.5946,
    defaultZoom: 13,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: true,
  },
  {
    id: "delhi",
    slug: "delhi",
    name: "Delhi",
    operator: "DTC & Cluster",
    state: "Delhi NCR",
    centerLat: 28.6139,
    centerLng: 77.209,
    defaultZoom: 12,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: true,
  },
  {
    id: "mumbai",
    slug: "mumbai",
    name: "Mumbai",
    operator: "BEST & MMR",
    state: "Maharashtra",
    centerLat: 19.076,
    centerLng: 72.8777,
    defaultZoom: 13,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: true,
  },
  {
    id: "ahmedabad",
    slug: "amts",
    name: "Ahmedabad",
    operator: "AMTS",
    state: "Gujarat",
    centerLat: 23.0225,
    centerLng: 72.5714,
    defaultZoom: 13,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: false,
  },
  {
    id: "telangana",
    slug: "tgsrtc",
    name: "Telangana (Hyderabad)",
    operator: "TGSRTC",
    state: "Telangana",
    centerLat: 17.385,
    centerLng: 78.4867,
    defaultZoom: 12,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: false,
  },
  {
    id: "andhra",
    slug: "apsrtc",
    name: "Andhra Pradesh",
    operator: "APSRTC",
    state: "Andhra Pradesh",
    centerLat: 16.5062,
    centerLng: 80.648,
    defaultZoom: 11,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: false,
  },
  {
    id: "chandigarh",
    slug: "tricity",
    name: "Chandigarh",
    operator: "CTU Tricity",
    state: "Chandigarh",
    centerLat: 30.7333,
    centerLng: 76.7794,
    defaultZoom: 12,
    feedProvider: "Reclaim City GTFS-RT",
    hasLiveNow: false,
  },
] as const;

export const LIVE_CITY_MAP = new Map<string, LiveCityConfig>(
  LIVE_CITIES.map((c) => [c.id, c]),
);

export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface NormalizedLiveBus {
  id: string;
  cityId: string;
  route: string;
  vehicleLabel: string;
  lat: number;
  lng: number;
  bearing: number | null;
  speedKmh: number | null;
  status: "moving" | "stopped";
  wheelchairAccessible: boolean;
  routeTracked: boolean;
  track: RoutePoint[];
  updatedSecondsAgo: number;
  timestamp: string;
}

interface RawLiveNowPayload {
  t?: number;
  step?: number;
  // fields: ["reg", "working", "lat", "lon", "heading", "speed_mps", "fix", "kind", "ahead"]
  v?: Array<
    [
      string,
      string,
      number,
      number,
      number | null,
      number | null,
      number | null,
      string | null,
      number[] | null,
    ]
  >;
}

interface RawGtfsEntity {
  id?: string;
  vehicle?: {
    currentStatus?: string;
    timestamp?: string | number;
    position?: {
      latitude?: number;
      longitude?: number;
      bearing?: number;
      speed?: number;
    };
    trip?: {
      routeId?: string;
      tripId?: string;
    };
    vehicle?: {
      id?: string;
      label?: string;
      licensePlate?: string;
      wheelchairAccessible?: string;
    };
  };
}

export interface CachedCityFeed {
  buses: NormalizedLiveBus[];
  snapshotEpochSec: number;
  stepSec: number;
  fetchedAtMs: number;
  fetchedAtIso: string;
}

// Stale-while-revalidate caching:
// - Fresh for 15s (each live/now.json snapshot carries 30s of exact road waypoints)
// - Stale-usable up to 180s while a single background refresh coalesces all traffic
const SOFT_TTL_MS = 15_000;
// Old positions are served (with their true age) while a slow source catches up.
const HARD_TTL_MS = 10 * 60_000;
const FEED_TIMEOUT_MS = 35_000;
const feedCache = new Map<string, CachedCityFeed>();
const inflightRequests = new Map<string, Promise<CachedCityFeed>>();

const ROUTE_MAP_TTL_MS = 6 * 60 * 60_000;
const routeNameMapCache = new Map<string, { map: Map<string, string>; fetchedAtMs: number }>();
const routeNameMapInflight = new Map<string, Promise<Map<string, string>>>();

function formatPublicRouteName(raw: string, cityId: string): string {
  let s = raw.trim();
  // Strip Reclaim City / operator internal prefixes & variant suffixes
  s = s.replace(/^[a-z]:/i, "");
  s = s.replace(/^(BEST|KDMT|TMT|VVMT|MTC|PMPML|AMTS)_/i, "");
  s = s.replace(/~\d+$/, "");
  s = s.replace(/\s+/g, " ").trim();

  if (cityId === "delhi") {
    // Delhi GTFS short names append UP / DOWN / STLUP / STLDOWN
    s = s.replace(/(DOWN|UP)$/i, "").trim();
  } else if (cityId === "ahmedabad") {
    // AMTS routes like "51T-D-TL", "72-U-MK", "33-D" -> "51T", "72", "33"
    s = s.replace(/-(U|D)(-[A-Z0-9]{1,4})?$/i, "").trim();
  }

  return s.length > 18 ? s.slice(0, 18).trim() : s;
}

async function getCityRouteNameMap(city: LiveCityConfig): Promise<Map<string, string>> {
  const cached = routeNameMapCache.get(city.id);
  if (cached && Date.now() - cached.fetchedAtMs < ROUTE_MAP_TTL_MS) {
    return cached.map;
  }

  const inflight = routeNameMapInflight.get(city.id);
  // An expired map is still good enough to answer with while it refreshes.
  if (inflight) return cached ? cached.map : inflight;

  const promise = (async () => {
    const map = new Map<string, string>();
    try {
      const planUrl = `https://maps.reclaim.city/${city.slug}/data/plan.json`;
      const plan = await fetchJsonWithTimeout<{ pats?: Array<[string, string, ...unknown[]]> }>(
        planUrl,
        30_000,
      );
      if (plan && Array.isArray(plan.pats)) {
        for (const pat of plan.pats) {
          if (!Array.isArray(pat) || pat.length < 2) continue;
          const rawKey = String(pat[0] ?? "").trim();
          const rawShort = String(pat[1] ?? "").trim();
          if (!rawKey || !rawShort) continue;
          const cleaned = formatPublicRouteName(rawShort, city.id);
          if (!cleaned) continue;
          const baseKey = rawKey.replace(/~\d+$/, "");
          if (!map.has(rawKey)) map.set(rawKey, cleaned);
          if (!map.has(baseKey)) map.set(baseKey, cleaned);
          const strippedPrefix = baseKey.replace(/^(BEST|KDMT|TMT|VVMT|MTC)_/i, "");
          if (strippedPrefix && !map.has(strippedPrefix)) {
            map.set(strippedPrefix, cleaned);
          }
        }
      }

      // These feeds use internal route IDs; public names come from the GTFS zip.
      if (["telangana", "andhra"].includes(city.id)) {
        for (const [routeId, shortName] of await getGtfsRouteNames(city.slug)) {
          if (shortName) map.set(routeId, formatPublicRouteName(shortName, city.id));
        }
      }

      // Mumbai live/vehicles.json carries explicit display route names at index 8 (e.g. "A-C-491")
      if (city.id === "mumbai") {
        const vehPayload = await fetchJsonWithTimeout<{ v?: Array<unknown[]> }>(
          `https://maps.reclaim.city/${city.slug}/live/vehicles.json`,
          8_000,
        );
        if (vehPayload && Array.isArray(vehPayload.v)) {
          for (const row of vehPayload.v) {
            if (!Array.isArray(row) || row.length < 9) continue;
            const working = String(row[1] ?? "").trim();
            const display = String(row[8] ?? "").trim();
            if (!working || !display) continue;
            const cleaned = formatPublicRouteName(display, city.id);
            if (!cleaned) continue;
            map.set(working, cleaned);
            const stripped = working.replace(/^(BEST|KDMT|TMT|VVMT)_/i, "");
            if (stripped) map.set(stripped, cleaned);
          }
        }
      }
    } catch (err) {
      logger.warn({ city: city.id, err }, "Failed to load static route name map");
      if (cached) return cached.map;
    }

    // An empty map means the download failed, so try again in a minute.
    const fetchedAtMs = map.size ? Date.now() : Date.now() - ROUTE_MAP_TTL_MS + 60_000;
    routeNameMapCache.set(city.id, { map, fetchedAtMs });
    return map;
  })().finally(() => {
    routeNameMapInflight.delete(city.id);
  });

  routeNameMapInflight.set(city.id, promise);
  return cached ? cached.map : promise;
}

function cleanRouteLabel(
  rawRouteId: string | undefined | null,
  vehicleLabel: string,
  routeNameMap?: Map<string, string>,
  cityId = "",
): string {
  if (!rawRouteId) return vehicleLabel.slice(0, 10) || "BUS";
  const trimmed = rawRouteId.trim();
  const base = trimmed.replace(/~\d+$/, "");

  if (routeNameMap && routeNameMap.size > 0) {
    const mapped =
      routeNameMap.get(trimmed) ??
      routeNameMap.get(base) ??
      routeNameMap.get(base.replace(/^(BEST|KDMT|TMT|VVMT|MTC)_/i, ""));
    if (mapped) return mapped;
  }

  if (trimmed.startsWith("BMTC:")) {
    return `BMTC-${trimmed.slice(5, 9).toUpperCase()}`;
  }
  const cleaned = formatPublicRouteName(trimmed, cityId);
  return cleaned || vehicleLabel.slice(0, 10) || "BUS";
}

function normalizeLiveNow(
  city: LiveCityConfig,
  payload: RawLiveNowPayload,
  routeByVehicleReg?: Map<string, string>,
  routeNameMap?: Map<string, string>,
): { buses: NormalizedLiveBus[]; snapshotEpochSec: number; stepSec: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const snapshotEpochSec =
    typeof payload.t === "number" && payload.t > 1_600_000_000 ? payload.t : nowSec;
  const stepSec = typeof payload.step === "number" && payload.step > 0 ? payload.step : 5;
  const rows = Array.isArray(payload.v) ? payload.v : [];
  const out: NormalizedLiveBus[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const [reg, working, rawLat, rawLon, rawHeading, rawSpeedMps, rawFix, kind, ahead] = row;
    const lat = Number(rawLat);
    const lng = Number(rawLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < 5 || lat > 38 || lng < 67 || lng > 98) continue;

    const vehicleLabel = String(reg || "BUS").trim();
    const publicRoute = routeByVehicleReg?.get(vehicleLabel.toUpperCase());
    const route = cleanRouteLabel(publicRoute || working, vehicleLabel, routeNameMap, city.id);
    const fixSec =
      typeof rawFix === "number" && rawFix > 1_600_000_000 ? rawFix : snapshotEpochSec;
    const updatedSecondsAgo = Math.max(0, Math.min(3600, nowSec - fixSec));
    if (updatedSecondsAgo > 900) continue;

    const bearing =
      rawHeading != null && Number.isFinite(Number(rawHeading))
        ? Math.round(((Number(rawHeading) % 360) + 360) % 360)
        : null;

    const speedKmh =
      rawSpeedMps != null && Number.isFinite(Number(rawSpeedMps)) && Number(rawSpeedMps) >= 0
        ? Math.round(Number(rawSpeedMps) * 3.6)
        : null;

    // Build exact road-following route track from `ahead` (pairs of lat, lon offsets in 1e-5 degrees)
    const track: RoutePoint[] = [{ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) }];
    let hasMovementOnTrack = false;
    if (kind === "r" && Array.isArray(ahead) && ahead.length >= 2) {
      for (let i = 0; i + 1 < ahead.length; i += 2) {
        const dLat = Number(ahead[i]) * 1e-5;
        const dLng = Number(ahead[i + 1]) * 1e-5;
        if (!Number.isFinite(dLat) || !Number.isFinite(dLng)) continue;
        if (Math.abs(dLat) > 1e-6 || Math.abs(dLng) > 1e-6) {
          hasMovementOnTrack = true;
        }
        track.push({
          lat: Number((lat + dLat).toFixed(5)),
          lng: Number((lng + dLng).toFixed(5)),
        });
      }
    }

    const isMoving =
      hasMovementOnTrack || (speedKmh != null && speedKmh >= 2);

    out.push({
      id: `${city.id}:${vehicleLabel}`,
      cityId: city.id,
      route,
      vehicleLabel,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      bearing,
      speedKmh,
      status: isMoving ? "moving" : "stopped",
      wheelchairAccessible: false,
      routeTracked: kind === "r" && hasMovementOnTrack,
      track: hasMovementOnTrack ? track : [{ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) }],
      updatedSecondsAgo,
      timestamp: new Date(fixSec * 1000).toISOString(),
    });
  }

  return { buses: out, snapshotEpochSec, stepSec };
}

function normalizeGtfsEntities(
  city: LiveCityConfig,
  entities: RawGtfsEntity[],
  headerTimestamp?: string | number,
  vehicleInfoRoutes?: Map<string, string>,
  routeNameMap?: Map<string, string>,
): { buses: NormalizedLiveBus[]; snapshotEpochSec: number; stepSec: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const parsedHeaderTs = headerTimestamp != null ? Number(headerTimestamp) : NaN;
  const validHeaderTs =
    Number.isFinite(parsedHeaderTs) && parsedHeaderTs > 1_600_000_000
      ? parsedHeaderTs
      : null;
  // A snapshot older than 15 minutes is not live: return no buses, but keep its
  // timestamp so clients can say when the feed last updated.
  if (validHeaderTs !== null && nowSec - validHeaderTs > 900) {
    return { buses: [], snapshotEpochSec: validHeaderTs, stepSec: 5 };
  }
  const refSec = nowSec;
  const out: NormalizedLiveBus[] = [];

  for (const entity of entities) {
    const v = entity.vehicle;
    const pos = v?.position;
    if (!v || !pos) continue;
    const lat = Number(pos.latitude);
    const lng = Number(pos.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < 5 || lat > 38 || lng < 67 || lng > 98) continue;

    const rawId = v.vehicle?.id || entity.id || `${lat.toFixed(4)}-${lng.toFixed(4)}`;
    const vehicleLabel = v.vehicle?.label || v.vehicle?.licensePlate || rawId;
    const infoRoute =
      vehicleInfoRoutes?.get(String(rawId).trim().toUpperCase()) ??
      vehicleInfoRoutes?.get(String(vehicleLabel).trim().toUpperCase());
    const rawRouteId = infoRoute || v.trip?.routeId?.trim();
    if (!rawRouteId) continue;

    const route = cleanRouteLabel(rawRouteId, vehicleLabel, routeNameMap, city.id);

    const rawTs = v.timestamp != null ? Number(v.timestamp) : refSec;
    const tsSec = Number.isFinite(rawTs) && rawTs > 1_600_000_000 ? rawTs : refSec;
    const ageRelativeToRef = Math.max(0, refSec - tsSec);
    if (ageRelativeToRef > 900) continue;
    const updatedSecondsAgo = Math.max(0, Math.min(3600, ageRelativeToRef));

    const bearing =
      pos.bearing != null && Number.isFinite(Number(pos.bearing))
        ? Math.round(((Number(pos.bearing) % 360) + 360) % 360)
        : null;

    const speedKmh =
      pos.speed != null && Number.isFinite(Number(pos.speed)) && Number(pos.speed) >= 0
        ? Math.round(Number(pos.speed) * 3.6)
        : null;

    const currentStatus = (v.currentStatus || "").toUpperCase();
    const isStopped = currentStatus === "STOPPED_AT" || (speedKmh !== null && speedKmh < 1);

    out.push({
      id: `${city.id}:${rawId}`,
      cityId: city.id,
      route,
      vehicleLabel,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      bearing,
      speedKmh,
      status: isStopped ? "stopped" : "moving",
      wheelchairAccessible: v.vehicle?.wheelchairAccessible === "WHEELCHAIR_ACCESSIBLE",
      routeTracked: false,
      track: [{ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) }],
      updatedSecondsAgo,
      timestamp: new Date(tsSec * 1000).toISOString(),
    });
  }

  return { buses: out, snapshotEpochSec: refSec, stepSec: 5 };
}

/** True when a GTFS-RT fallback feed has stopped updating. */
function isFeedOutdated(cityId: string, feed: CachedCityFeed | null): boolean {
  if (!feed || LIVE_CITY_MAP.get(cityId)?.hasLiveNow) return false;
  return Date.now() / 1000 - feed.snapshotEpochSec > 900;
}

export async function getCityLiveFeed(cityId: string): Promise<CachedCityFeed> {
  const city = LIVE_CITY_MAP.get(cityId);
  if (!city) {
    throw new Error(`Unsupported live city: ${cityId}`);
  }

  const cached = feedCache.get(cityId);
  const now = Date.now();
  if (cached && now - cached.fetchedAtMs < SOFT_TTL_MS) {
    return cached;
  }

  const startRefresh = (): Promise<CachedCityFeed> => {
    const existingInflight = inflightRequests.get(cityId);
    if (existingInflight) return existingInflight;

    const promise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
      try {
        const url = city.hasLiveNow
          ? `https://maps.reclaim.city/${city.slug}/live/now.json`
          : `https://maps.reclaim.city/${city.slug}/rt/vehicle_positions.json`;

        const response = await fetch(url, {
          signal: controller.signal,
          headers: {
            "User-Agent": "Synquify/0.4 (open-transit-map)",
            Accept: "application/json",
          },
        });
        if (!response.ok) {
          throw new Error(`Upstream feed returned HTTP ${response.status}`);
        }

        let normalized: {
          buses: NormalizedLiveBus[];
          snapshotEpochSec: number;
          stepSec: number;
        };
        if (city.hasLiveNow) {
          // Fetch live/now.json (road-snapped waypoints), vehicle_positions.json (public route numbers),
          // and the 6-hour-cached static route-name map in parallel
          const gtfsUrl = `https://maps.reclaim.city/${city.slug}/rt/vehicle_positions.json`;
          const [payload, gtfsPayload, routeNameMap] = await Promise.all([
            response.json() as Promise<RawLiveNowPayload>,
            fetch(gtfsUrl, {
              signal: controller.signal,
              headers: {
                "User-Agent": "Synquify/0.4 (open-transit-map)",
                Accept: "application/json",
              },
            })
              .then((r) => (r.ok ? (r.json() as Promise<{ entity?: RawGtfsEntity[] }>) : null))
              .catch(() => null),
            getCityRouteNameMap(city),
          ]);

          const routeByVehicleReg = new Map<string, string>();
          if (gtfsPayload && Array.isArray(gtfsPayload.entity)) {
            for (const ent of gtfsPayload.entity) {
              const v = ent.vehicle;
              const routeId = v?.trip?.routeId?.trim();
              if (!routeId) continue;
              const candidates = [v?.vehicle?.label, v?.vehicle?.licensePlate, v?.vehicle?.id];
              for (const cand of candidates) {
                if (cand && cand.trim()) {
                  routeByVehicleReg.set(cand.trim().toUpperCase(), routeId);
                }
              }
            }
          }

          normalized = normalizeLiveNow(city, payload, routeByVehicleReg, routeNameMap);
        } else {
          const infoUrl = `https://maps.reclaim.city/${city.slug}/rt/vehicles_info.json`;
          const [payload, infoPayload, routeNameMap] = await Promise.all([
            response.json() as Promise<{
              header?: { timestamp?: string | number };
              entity?: RawGtfsEntity[];
            }>,
            fetch(infoUrl, {
              signal: controller.signal,
              headers: {
                "User-Agent": "Synquify/0.4 (open-transit-map)",
                Accept: "application/json",
              },
            })
              .then((r) => (r.ok ? (r.json() as Promise<{ v?: Record<string, { route?: string }> }>) : null))
              .catch(() => null),
            getCityRouteNameMap(city),
          ]);

          const vehicleInfoRoutes = new Map<string, string>();
          if (infoPayload?.v && typeof infoPayload.v === "object") {
            for (const [vid, meta] of Object.entries(infoPayload.v)) {
              if (meta?.route && meta.route.trim()) {
                vehicleInfoRoutes.set(vid.trim().toUpperCase(), meta.route.trim());
              }
            }
          }

          normalized = normalizeGtfsEntities(
            city,
            Array.isArray(payload.entity) ? payload.entity : [],
            payload.header?.timestamp,
            vehicleInfoRoutes,
            routeNameMap,
          );

          const tripByBusId = new Map<string, string>();
          for (const e of payload.entity ?? []) {
            const rawId = e.vehicle?.vehicle?.id || e.id;
            const tripId = e.vehicle?.trip?.tripId;
            if (rawId && tripId) tripByBusId.set(`${city.id}:${rawId}`, tripId);
          }
          attachPathTracks(city.id, normalized.buses, tripByBusId, normalized.snapshotEpochSec);
        }

        const entry: CachedCityFeed = {
          buses: normalized.buses,
          snapshotEpochSec: normalized.snapshotEpochSec,
          stepSec: normalized.stepSec,
          fetchedAtMs: Date.now(),
          fetchedAtIso: new Date().toISOString(),
        };
        feedCache.set(cityId, entry);
        return entry;
      } catch (err) {
        logger.warn({ err, cityId }, "Failed fetching live transit feed");
        if (cached) return cached;
        throw err;
      } finally {
        clearTimeout(timer);
        inflightRequests.delete(cityId);
      }
    })();

    inflightRequests.set(cityId, promise);
    return promise;
  };

  // Serve stale immediately while ONE background refresh updates the cache (zero thundering herd)
  if (cached && now - cached.fetchedAtMs < HARD_TTL_MS) {
    void startRefresh().catch(() => {});
    const ageSec = Math.round((now - cached.fetchedAtMs) / 1000);
    return {
      ...cached,
      buses: cached.buses.map((b) => ({ ...b, updatedSecondsAgo: b.updatedSecondsAgo + ageSec })),
    };
  }

  return startRefresh();
}

// ── Route stops & real-time journey progress ─────────────────────────────────

export type JourneyStopStatus = "passed" | "current" | "next" | "upcoming";

export interface BusJourneyStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sequence: number;
  minFromStart: number;
  status: JourneyStopStatus;
  etaMin: number | null;
}

export interface BusJourneyResult {
  available: boolean;
  cityId: string;
  vehicleLabel: string;
  resolvedRoute: string;
  origin: string | null;
  destination: string | null;
  totalStops: number;
  coveredStops: number;
  remainingStops: number;
  progressPercent: number;
  currentStopIndex: number;
  runMin: number | null;
  etaToDestinationMin: number | null;
  service: string | null;
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
  occupancyStatus: string | null;
  stops: BusJourneyStop[];
  routePath: RoutePoint[];
}

interface RawRouteStop {
  id?: string;
  name?: string;
  lat?: number;
  lon?: number;
  min_from_start?: number;
}

interface RawRouteDirection {
  towards?: string;
  run_min?: number;
  stops_count?: number;
  stops?: RawRouteStop[];
}

interface RawRoutePayload {
  route?: string;
  directions?: RawRouteDirection[];
}

interface RawTransitBusLookup {
  buses?: Array<{
    bus?: string;
    lat?: number;
    lon?: number;
    bearing?: number;
    route?: string;
    route_id?: string;
    trip_id?: string;
    service?: string;
    ac?: boolean;
    electric?: boolean;
    low_floor?: boolean;
  }>;
}

const ROUTE_CACHE_TTL_MS = 30 * 60_000;
const MAX_ROUTE_CACHE_ENTRIES = 800;
const routeStopsCache = new Map<
  string,
  { payload: RawRoutePayload; fetchedAtMs: number }
>();
const missingRoutes = new Map<string, number>();
const inflightRouteRequests = new Map<string, Promise<RawRoutePayload | null>>();

const BUS_LOOKUP_TTL_MS = 15_000;
const MAX_BUS_LOOKUP_ENTRIES = 2_000;
const busLookupCache = new Map<
  string,
  { payload: RawTransitBusLookup | null; fetchedAtMs: number }
>();
const inflightBusLookups = new Map<string, Promise<RawTransitBusLookup | null>>();

function setBoundedCache<T>(map: Map<string, T>, key: string, value: T, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

function transitSystemForCity(cityId: string): string {
  switch (cityId) {
    case "ahmedabad":
      return "amts";
    case "telangana":
      return "tgsrtc";
    case "andhra":
      return "apsrtc";
    case "chandigarh":
      return "tricity";
    default:
      return cityId;
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8_000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Synquify/0.4 (open-transit-map)",
        Accept: "application/json",
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTransitBusLookup(
  system: string,
  vehicleLabel: string,
): Promise<RawTransitBusLookup | null> {
  const key = `${system}:${vehicleLabel.toUpperCase()}`;
  const cached = busLookupCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < BUS_LOOKUP_TTL_MS) {
    return cached.payload;
  }

  const inflight = inflightBusLookups.get(key);
  if (inflight) return inflight;

  const url = `https://api.reclaim.city/transit/v1/buses?system=${encodeURIComponent(system)}&bus=${encodeURIComponent(vehicleLabel)}`;
  const promise = fetchJsonWithTimeout<RawTransitBusLookup>(url, 7_000)
    .then((payload) => {
      setBoundedCache(
        busLookupCache,
        key,
        { payload, fetchedAtMs: Date.now() },
        MAX_BUS_LOOKUP_ENTRIES,
      );
      return payload;
    })
    .finally(() => {
      inflightBusLookups.delete(key);
    });

  inflightBusLookups.set(key, promise);
  return promise;
}

async function fetchRouteSchedule(
  system: string,
  routeCode: string,
): Promise<RawRoutePayload | null> {
  const key = `${system}:${routeCode.toUpperCase()}`;
  const cached = routeStopsCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < ROUTE_CACHE_TTL_MS) {
    return cached.payload;
  }

  if (Date.now() - (missingRoutes.get(key) ?? 0) < 5 * 60_000) return null;

  const inflight = inflightRouteRequests.get(key);
  if (inflight) return inflight;

  const url = `https://api.reclaim.city/transit/v1/route?system=${encodeURIComponent(system)}&route=${encodeURIComponent(routeCode)}`;
  const promise = fetchJsonWithTimeout<RawRoutePayload>(url, 8_000)
    .then(async (payload) => {
      // AMTS lists each direction separately ("53-U", "53-D"); buses are labelled "53".
      if (!payload?.directions?.length && system === "amts") {
        const sides = await Promise.all(
          ["U", "D"].map((side) =>
            fetchJsonWithTimeout<RawRoutePayload>(`${url}-${side}`, 8_000),
          ),
        );
        const directions = sides.flatMap((s) => s?.directions ?? []);
        payload = directions.length ? { route: routeCode, directions } : null;
      }
      if (!payload?.directions?.length && ["tgsrtc", "apsrtc"].includes(system)) {
        payload = await getGtfsRoute(system, routeCode).catch((err) => {
          logger.warn({ err, system, routeCode }, "GTFS route fallback failed");
          return null;
        });
      }
      if (payload && Array.isArray(payload.directions) && payload.directions.length > 0) {
        setBoundedCache(
          routeStopsCache,
          key,
          { payload, fetchedAtMs: Date.now() },
          MAX_ROUTE_CACHE_ENTRIES,
        );
        return payload;
      }
      setBoundedCache(missingRoutes, key, Date.now(), MAX_ROUTE_CACHE_ENTRIES);
      return null;
    })
    .finally(() => {
      inflightRouteRequests.delete(key);
    });

  inflightRouteRequests.set(key, promise);
  return promise;
}

/**
 * Projects a GPS point (lat, lng) onto a segment [A -> B] using local flat-earth meters.
 * Returns perpendicular distance in meters, clamped fraction t in [0, 1], and unit segment vector.
 */
function projectPointOnSegment(
  lat: number,
  lng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): { distMeters: number; frac: number; segUnitE: number; segUnitN: number } {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * cosLat;

  const px = (lng - aLng) * mPerDegLng;
  const py = (lat - aLat) * mPerDegLat;
  const bx = (bLng - aLng) * mPerDegLng;
  const by = (bLat - aLat) * mPerDegLat;

  const lenSq = bx * bx + by * by;
  const len = Math.sqrt(lenSq);
  const frac = lenSq > 1e-3 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0;

  const projX = bx * frac;
  const projY = by * frac;
  const distMeters = Math.hypot(px - projX, py - projY);

  return {
    distMeters,
    frac,
    segUnitE: len > 1e-3 ? bx / len : 0,
    segUnitN: len > 1e-3 ? by / len : 0,
  };
}

export async function getBusJourney(params: {
  cityId: string;
  vehicleLabel: string;
  route?: string;
  lat?: number;
  lng?: number;
  bearing?: number | null;
}): Promise<BusJourneyResult> {
  const system = transitSystemForCity(params.cityId);

  // 1. Resolve true human-readable route number & freshest GPS from Transit API (coalesced + cached)
  const lookup = await fetchTransitBusLookup(system, params.vehicleLabel);
  const liveMatch = lookup?.buses?.[0];

  const resolvedRoute =
    liveMatch?.route?.trim() ||
    params.route?.trim() ||
    params.vehicleLabel;

  const busLat =
    params.lat != null && Number.isFinite(params.lat)
      ? params.lat
      : liveMatch?.lat ?? null;
  const busLng =
    params.lng != null && Number.isFinite(params.lng)
      ? params.lng
      : liveMatch?.lon ?? null;
  const busBearing =
    params.bearing != null && Number.isFinite(params.bearing)
      ? params.bearing
      : liveMatch?.bearing ?? null;

  const vehicleAttrs = {
    service: liveMatch?.service?.trim() || null,
    ac: Boolean(liveMatch?.ac),
    electric: Boolean(liveMatch?.electric),
    lowFloor: Boolean(liveMatch?.low_floor),
    // None of the 6 Indian open GTFS-RT feeds publish live passenger occupancy/crowding
    occupancyStatus: null as string | null,
  };

  const emptyResult: BusJourneyResult = {
    available: false,
    cityId: params.cityId,
    vehicleLabel: params.vehicleLabel,
    resolvedRoute,
    origin: null,
    destination: null,
    totalStops: 0,
    coveredStops: 0,
    remainingStops: 0,
    progressPercent: 0,
    currentStopIndex: 0,
    runMin: null,
    etaToDestinationMin: null,
    ...vehicleAttrs,
    stops: [],
    routePath: [],
  };

  // 2. Fetch ordered stops for the resolved route (and fall back to raw route param if needed)
  let routeData = await fetchRouteSchedule(system, resolvedRoute);
  if (!routeData && params.route && params.route !== resolvedRoute) {
    routeData = await fetchRouteSchedule(system, params.route);
  }
  if (!routeData || !Array.isArray(routeData.directions) || routeData.directions.length === 0) {
    return emptyResult;
  }

  // 3. Pick the direction whose stop sequence & travel heading best match this bus
  let bestDir: RawRouteDirection | null = null;
  let bestSegIdx = 0;
  let bestFrac = 0;
  let bestScore = Number.POSITIVE_INFINITY;

  const hasBearing = busBearing != null && Number.isFinite(busBearing);
  const bearingRad = hasBearing ? (busBearing! * Math.PI) / 180 : 0;
  const busUnitE = Math.sin(bearingRad);
  const busUnitN = Math.cos(bearingRad);

  for (const dir of routeData.directions) {
    const rawStops = Array.isArray(dir.stops) ? dir.stops : [];
    const validStops = rawStops.filter(
      (s) =>
        s.name &&
        typeof s.lat === "number" &&
        typeof s.lon === "number" &&
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lon),
    );
    if (validStops.length < 2) continue;

    if (busLat == null || busLng == null) {
      bestDir = { ...dir, stops: validStops };
      bestSegIdx = 0;
      bestFrac = 0;
      break;
    }

    let dirBestDist = Number.POSITIVE_INFINITY;
    let dirBestSeg = 0;
    let dirBestFrac = 0;
    let dirBestAlign = 0;

    for (let i = 0; i < validStops.length - 1; i++) {
      const a = validStops[i];
      const b = validStops[i + 1];
      const proj = projectPointOnSegment(busLat, busLng, a.lat!, a.lon!, b.lat!, b.lon!);
      const align = hasBearing
        ? proj.segUnitE * busUnitE + proj.segUnitN * busUnitN
        : 0;
      // Combine distance and heading alignment when choosing segment inside direction
      const segScore = proj.distMeters - align * 120;
      if (segScore < dirBestDist) {
        dirBestDist = segScore;
        dirBestSeg = i;
        dirBestFrac = proj.frac;
        dirBestAlign = align;
      }
    }

    // Strongly favor the direction aligned with the bus's compass bearing (resolves UP vs DOWN)
    const dirScore = dirBestDist - dirBestAlign * 500;
    if (dirScore < bestScore) {
      bestScore = dirScore;
      bestDir = { ...dir, stops: validStops };
      bestSegIdx = dirBestSeg;
      bestFrac = dirBestFrac;
    }
  }

  if (!bestDir || !bestDir.stops || bestDir.stops.length < 2) {
    return emptyResult;
  }

  const ordered = bestDir.stops;
  const totalStops = ordered.length;
  const progressFloat = (bestSegIdx + bestFrac) / (totalStops - 1);
  const progressPercent = Math.max(0, Math.min(100, Math.round(progressFloat * 100)));

  const startMin = ordered[bestSegIdx].min_from_start ?? 0;
  const nextMin = ordered[bestSegIdx + 1]?.min_from_start ?? startMin;
  const currentMin = startMin + (nextMin - startMin) * bestFrac;
  const runMin =
    typeof bestDir.run_min === "number"
      ? bestDir.run_min
      : ordered[totalStops - 1].min_from_start ?? null;

  // Determine exact current/next stop boundary
  const atCurrentStop = bestFrac < 0.25;
  const arrivingNextStop = bestFrac > 0.85 && bestSegIdx + 1 < totalStops;
  const currentStopIndex = arrivingNextStop ? bestSegIdx + 1 : bestSegIdx;
  const coveredStops = Math.min(totalStops, currentStopIndex + 1);
  const remainingStops = Math.max(0, totalStops - coveredStops);

  const stops: BusJourneyStop[] = ordered.map((s, idx) => {
    const minFromStart = Math.round(s.min_from_start ?? 0);
    let status: JourneyStopStatus;
    if (atCurrentStop || arrivingNextStop) {
      if (idx < currentStopIndex) status = "passed";
      else if (idx === currentStopIndex) status = "current";
      else if (idx === currentStopIndex + 1) status = "next";
      else status = "upcoming";
    } else {
      if (idx <= bestSegIdx) status = "passed";
      else if (idx === bestSegIdx + 1) status = "next";
      else status = "upcoming";
    }

    const etaMin =
      status === "passed"
        ? null
        : status === "current"
          ? 0
          : Math.max(1, Math.round(minFromStart - currentMin));

    return {
      id: String(s.id ?? `stop-${idx}`),
      name: String(s.name ?? `Stop ${idx + 1}`),
      lat: Number(s.lat),
      lng: Number(s.lon),
      sequence: idx + 1,
      minFromStart,
      status,
      etaMin,
    };
  });

  const etaToDestinationMin =
    runMin != null ? Math.max(0, Math.round(runMin - currentMin)) : null;

  const routePath = await snapWaypointsToRoad(
    stops.map((s) => ({ lat: s.lat, lng: s.lng })),
    "driving",
  );

  return {
    available: true,
    cityId: params.cityId,
    vehicleLabel: params.vehicleLabel,
    resolvedRoute: routeData.route || resolvedRoute,
    origin: stops[0]?.name ?? null,
    destination: bestDir.towards || stops[stops.length - 1]?.name || null,
    totalStops,
    coveredStops,
    remainingStops,
    progressPercent,
    currentStopIndex,
    runMin,
    etaToDestinationMin,
    ...vehicleAttrs,
    stops,
    routePath,
  };
}

// ── Stop search & live buses serving a stop ──────────────────────────────────

export interface LiveStopMatch {
  id: string;
  name: string;
  lat: number;
  lng: number;
  tripsADay: number;
}

export interface StopRouteSummary {
  route: string;
  towards: string;
  liveBusesCount: number;
  nextEtaMin: number | null;
}

export interface StopLiveBus {
  id: string;
  vehicleLabel: string;
  route: string;
  towards: string;
  inMin: number | null;
  delayMin: number | null;
  service: string | null;
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
  lat: number | null;
  lng: number | null;
}

export interface LiveStopBusesResult {
  cityId: string;
  stop: LiveStopMatch;
  routes: StopRouteSummary[];
  buses: StopLiveBus[];
}

interface RawStopsSearchPayload {
  places?: Array<{
    name?: string;
    kind?: string;
    lat?: number;
    lon?: number;
    stop_ids?: string[];
    trips_a_day?: number;
  }>;
}

interface RawDeparturesPayload {
  stop?: {
    name?: string;
    stop_ids?: string[];
    lat?: number;
    lon?: number;
  };
  live?: {
    buses?: Array<{
      bus?: string;
      route?: string;
      towards?: string;
      in_min?: number;
      delay_min?: number;
      service?: string;
      ac?: boolean;
      electric?: boolean;
      low_floor?: boolean;
    }>;
  };
}

const STOP_SEARCH_TTL_MS = 10 * 60_000;
const stopSearchCache = new Map<string, { items: LiveStopMatch[]; fetchedAtMs: number }>();

const STOP_BUSES_TTL_MS = 15_000;
const stopBusesCache = new Map<string, { result: LiveStopBusesResult; fetchedAtMs: number }>();

// Networks whose stop search is slow upstream are searched from their timetable.
const LOCAL_STOP_SEARCH = ["tgsrtc", "apsrtc"];
const localStops = new Map<string, GtfsStop[]>();

async function loadLocalStops(system: string): Promise<void> {
  try {
    localStops.set(system, await getGtfsStops(system));
  } catch (err) {
    logger.warn({ err, system }, "Failed to load stop list");
  }
}

function searchLocalStops(system: string, query: string): LiveStopMatch[] {
  const stops = localStops.get(system);
  if (!stops) return [];
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
  const q = norm(query);
  // Stops arrive busiest first, so the first of each name is the one to keep.
  const byName = new Map<string, LiveStopMatch>();
  for (const stop of stops) {
    const name = norm(stop.name);
    if (name.includes(q) && !byName.has(name)) byName.set(name, stop);
  }
  const rank = ([name]: [string, LiveStopMatch]) => (name.startsWith(q) ? 0 : 1);
  return [...byName].sort((a, b) => rank(a) - rank(b)).slice(0, 10).map(([, stop]) => stop);
}

/** Loads a region's data before the first visitor asks for it. */
export async function warmCity(cityId: string): Promise<void> {
  const system = transitSystemForCity(cityId);
  if (LOCAL_STOP_SEARCH.includes(system)) await loadLocalStops(system);
  await getCityLiveFeed(cityId);
}

export async function searchCityStops(
  cityId: string,
  query: string,
): Promise<LiveStopMatch[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const system = transitSystemForCity(cityId);
  if (LOCAL_STOP_SEARCH.includes(system)) {
    void loadLocalStops(system); // returns at once when loaded; refreshes when old
    const local = searchLocalStops(system, trimmed);
    if (local.length) return local;
  }
  const key = `${system}:${trimmed.toLowerCase()}`;
  const cached = stopSearchCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < STOP_SEARCH_TTL_MS) {
    return cached.items;
  }

  const url = `https://api.reclaim.city/transit/v1/stops?system=${encodeURIComponent(system)}&q=${encodeURIComponent(trimmed)}`;
  const payload = await fetchJsonWithTimeout<RawStopsSearchPayload>(url, 7_000);
  const places = Array.isArray(payload?.places) ? payload.places : [];

  // Keep only genuine GTFS bus stops (exclude landmarks/random places)
  // and deduplicate by normalized stop name, preferring the busiest platform.
  const byName = new Map<string, LiveStopMatch>();
  for (const p of places) {
    const cleanName = p.name?.trim();
    if (!cleanName || typeof p.lat !== "number" || typeof p.lon !== "number") continue;
    const kind = (p.kind ?? "").trim().toLowerCase();
    const stopIds = Array.isArray(p.stop_ids)
      ? p.stop_ids.map((id) => String(id).trim()).filter(Boolean)
      : [];
    if ((kind && kind !== "stop") || stopIds.length === 0) continue;

    const normName = cleanName.toLowerCase().replace(/\s+/g, " ");
    const tripsADay = Math.max(0, Math.round(p.trips_a_day ?? 0));
    const existing = byName.get(normName);
    if (!existing || tripsADay > existing.tripsADay) {
      byName.set(normName, {
        id: stopIds[0],
        name: cleanName,
        lat: Number(p.lat.toFixed(5)),
        lng: Number(p.lon.toFixed(5)),
        tripsADay,
      });
    }
  }

  const items = Array.from(byName.values()).slice(0, 10);

  // Don't remember a failed lookup as "no such stop".
  if (payload) setBoundedCache(stopSearchCache, key, { items, fetchedAtMs: Date.now() }, 600);
  return items;
}

export async function getStopServingBuses(
  cityId: string,
  stopIdOrName: string,
): Promise<LiveStopBusesResult> {
  const system = transitSystemForCity(cityId);
  const key = `${system}:${stopIdOrName.toLowerCase()}`;
  const cached = stopBusesCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < STOP_BUSES_TTL_MS) {
    return cached.result;
  }

  const url = `https://api.reclaim.city/transit/v1/departures?system=${encodeURIComponent(system)}&stop=${encodeURIComponent(stopIdOrName)}`;
  const [payload, liveFeed] = await Promise.all([
    fetchJsonWithTimeout<RawDeparturesPayload>(url, 8_000),
    getCityLiveFeed(cityId).catch(() => null),
  ]);

  const liveByReg = new Map<string, NormalizedLiveBus>();
  if (liveFeed) {
    for (const b of liveFeed.buses) {
      liveByReg.set(b.vehicleLabel.toUpperCase(), b);
    }
  }

  const rawStop = payload?.stop;
  const city = LIVE_CITY_MAP.get(cityId);
  const stop: LiveStopMatch = {
    id: rawStop?.stop_ids?.[0] || stopIdOrName,
    name: rawStop?.name || stopIdOrName,
    lat: typeof rawStop?.lat === "number" ? Number(rawStop.lat.toFixed(5)) : (city?.centerLat ?? 0),
    lng: typeof rawStop?.lon === "number" ? Number(rawStop.lon.toFixed(5)) : (city?.centerLng ?? 0),
    tripsADay: 0,
  };

  const rawBuses =
    !isFeedOutdated(cityId, liveFeed) && Array.isArray(payload?.live?.buses)
      ? payload.live.buses
      : [];
  const buses: StopLiveBus[] = [];
  const seenBus = new Set<string>();
  const routeMap = new Map<
    string,
    { route: string; towards: string; liveBusesCount: number; nextEtaMin: number | null }
  >();

  for (const b of rawBuses) {
    const vehicleLabel = String(b.bus || "").trim();
    const route = String(b.route || "").trim();
    if (!vehicleLabel || !route) continue;
    if (seenBus.has(`${vehicleLabel}:${route}`)) continue;
    seenBus.add(`${vehicleLabel}:${route}`);

    const inMin =
      typeof b.in_min === "number" && Number.isFinite(b.in_min)
        ? Math.max(0, Math.round(b.in_min))
        : null;
    const delayMin =
      typeof b.delay_min === "number" && Number.isFinite(b.delay_min)
        ? Math.round(b.delay_min)
        : null;
    const towards = String(b.towards || "Terminus").trim();
    const livePos = liveByReg.get(vehicleLabel.toUpperCase());

    buses.push({
      id: `${cityId}:${vehicleLabel}`,
      vehicleLabel,
      route,
      towards,
      inMin,
      delayMin,
      service: b.service?.trim() || null,
      ac: Boolean(b.ac),
      electric: Boolean(b.electric),
      lowFloor: Boolean(b.low_floor),
      lat: livePos?.lat ?? null,
      lng: livePos?.lng ?? null,
    });

    const routeKey = `${route.toUpperCase()}::${towards.toUpperCase()}`;
    const existing = routeMap.get(routeKey);
    if (!existing) {
      routeMap.set(routeKey, {
        route,
        towards,
        liveBusesCount: 1,
        nextEtaMin: inMin,
      });
    } else {
      existing.liveBusesCount += 1;
      if (inMin != null && (existing.nextEtaMin == null || inMin < existing.nextEtaMin)) {
        existing.nextEtaMin = inMin;
      }
    }
  }

  const routes = Array.from(routeMap.values()).sort((a, b) => {
    const etaA = a.nextEtaMin ?? 999;
    const etaB = b.nextEtaMin ?? 999;
    if (etaA !== etaB) return etaA - etaB;
    return b.liveBusesCount - a.liveBusesCount;
  });

  const result: LiveStopBusesResult = {
    cityId,
    stop,
    routes: routes.slice(0, 40),
    buses: buses.slice(0, 50),
  };

  setBoundedCache(stopBusesCache, key, { result, fetchedAtMs: Date.now() }, 400);
  return result;
}

// ── Fastest Source -> Destination Trip Planning ──────────────────────────────

export interface TripPlanPlace {
  name: string;
  lat: number;
  lng: number;
}

export interface TripPlanLeg {
  kind: "bus" | "walk";
  route: string | null;
  towards: string | null;
  boardStop: string | null;
  alightStop: string | null;
  boardAt: string | null;
  arriveAt: string | null;
  stopsCount: number | null;
  walkMin: number | null;
  walkMeters: number | null;
  otherRoutes: string[];
  liveBusesOnRoute: number;
  liveBusId: string | null;
  liveVehicleLabel: string | null;
  liveLat: number | null;
  liveLng: number | null;
  liveBuses: NormalizedLiveBus[];
  path: RoutePoint[];
  stops: TripPlanPlace[];
}

export interface TripPlanOption {
  label: string | null;
  leave: string;
  arrive: string;
  totalMin: number;
  rideMin: number;
  walkMin: number;
  waitMin: number;
  changes: number;
  legs: TripPlanLeg[];
}

export interface TripPlanResult {
  cityId: string;
  from: TripPlanPlace | null;
  to: TripPlanPlace | null;
  options: TripPlanOption[];
  requestedTime: string | null;
  effectiveTime: string | null;
  fallbackNote: string | null;
  error: string | null;
}

interface RawPlanPayload {
  error?: string;
  found?: string;
  time?: { leave_after?: string };
  from?: { name?: string; lat?: number; lon?: number };
  to?: { name?: string; lat?: number; lon?: number };
  options?: Array<{
    label?: string;
    leave?: string;
    arrive?: string;
    total_min?: number;
    ride_min?: number;
    walk_min?: number;
    wait_min?: number;
    changes?: number;
    legs?: Array<{
      bus?: string;
      towards?: string;
      board?: string;
      board_stop_id?: string;
      alight?: string;
      alight_stop_id?: string;
      board_at?: string;
      arrive_at?: string;
      stops?: number;
      walk_min?: number;
      walk_m?: number;
      role?: string;
      other_routes_same_stretch?: string[];
    }>;
  }>;
}

interface RawRouteDirStop {
  id?: string;
  name?: string;
  lat?: number;
  lon?: number;
}

interface RawRouteLiveBus {
  bus?: string;
  lat?: number;
  lon?: number;
  bearing?: number;
  fix_age_s?: number;
  status?: string;
  speed_kmh?: number;
}

interface RawRouteDirectionsPayload {
  directions?: Array<{
    towards?: string;
    stops?: RawRouteDirStop[];
  }>;
  live?: {
    buses_now?: number;
    buses?: RawRouteLiveBus[];
  };
}

interface CachedRouteMeta {
  directions: Array<{ towards: string; stops: Array<{ id: string; name: string; lat: number; lng: number }> }>;
  liveBuses: RawRouteLiveBus[];
  fetchedAtMs: number;
}

const ROUTE_DIR_TTL_MS = 20_000;
const routeDirectionsCache = new Map<string, CachedRouteMeta>();

const ROAD_GEOM_TTL_MS = 60 * 60_000;
const roadGeometryCache = new Map<string, { path: RoutePoint[]; fetchedAtMs: number }>();

async function getCachedRouteMeta(system: string, routeCode: string): Promise<CachedRouteMeta> {
  const key = `${system}:${routeCode.toUpperCase()}`;
  const cached = routeDirectionsCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < ROUTE_DIR_TTL_MS) {
    return cached;
  }

  const url = `https://api.reclaim.city/transit/v1/route?system=${encodeURIComponent(system)}&route=${encodeURIComponent(routeCode)}`;
  const payload = await fetchJsonWithTimeout<RawRouteDirectionsPayload>(url, 7_000);
  const dirs = (payload?.directions ?? [])
    .map((d) => ({
      towards: String(d.towards ?? "").trim(),
      stops: (d.stops ?? [])
        .filter(
          (s): s is RawRouteDirStop & { lat: number; lon: number } =>
            typeof s.lat === "number" && typeof s.lon === "number",
        )
        .map((s) => ({
          id: String(s.id ?? "").trim(),
          name: String(s.name ?? "").trim(),
          lat: Number(s.lat.toFixed(5)),
          lng: Number(s.lon.toFixed(5)),
        })),
    }))
    .filter((d) => d.stops.length >= 2);

  const liveBuses = Array.isArray(payload?.live?.buses) ? payload.live.buses : [];
  const meta: CachedRouteMeta = {
    directions: dirs,
    liveBuses,
    fetchedAtMs: Date.now(),
  };

  setBoundedCache(routeDirectionsCache, key, meta, 400);
  return meta;
}

function sliceLegStops(
  directions: Array<{ towards: string; stops: Array<{ id: string; name: string; lat: number; lng: number }> }>,
  boardStopId: string | null,
  boardName: string | null,
  alightStopId: string | null,
  alightName: string | null,
  towards: string | null,
): TripPlanPlace[] {
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const bId = norm(boardStopId);
  const aId = norm(alightStopId);
  const bName = norm(boardName);
  const aName = norm(alightName);
  const tw = norm(towards);

  // Try directions matching `towards` first
  const ordered = [...directions].sort((x, y) => {
    const xHit = tw && norm(x.towards).includes(tw) ? 1 : 0;
    const yHit = tw && norm(y.towards).includes(tw) ? 1 : 0;
    return yHit - xHit;
  });

  for (const dir of ordered) {
    const stops = dir.stops;
    const findIdx = (id: string, name: string, fromIdx = 0) => {
      if (id) {
        const i = stops.findIndex((s, idx) => idx >= fromIdx && norm(s.id) === id);
        if (i >= 0) return i;
      }
      if (name) {
        const exact = stops.findIndex((s, idx) => idx >= fromIdx && norm(s.name) === name);
        if (exact >= 0) return exact;
        const partial = stops.findIndex(
          (s, idx) => idx >= fromIdx && (norm(s.name).includes(name) || name.includes(norm(s.name))),
        );
        if (partial >= 0) return partial;
      }
      return -1;
    };

    const start = findIdx(bId, bName, 0);
    if (start >= 0) {
      const end = findIdx(aId, aName, start + 1);
      if (end > start) {
        return stops.slice(start, end + 1).map((s) => ({
          name: s.name,
          lat: s.lat,
          lng: s.lng,
        }));
      }
    }
  }
  return [];
}

async function snapWaypointsToRoad(points: RoutePoint[], profile: "driving" | "foot" = "driving"): Promise<RoutePoint[]> {
  if (points.length < 2) return points;

  // Downsample to <= 22 waypoints evenly so OSRM stays fast (<500ms)
  const maxWp = 22;
  let waypoints = points;
  if (points.length > maxWp) {
    const sampled: RoutePoint[] = [points[0]];
    for (let i = 1; i < maxWp - 1; i++) {
      const idx = Math.round((i * (points.length - 1)) / (maxWp - 1));
      sampled.push(points[idx]);
    }
    sampled.push(points[points.length - 1]);
    waypoints = sampled;
  }

  const coordStr = waypoints.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
  const cacheKey = `${profile}:${coordStr}`;
  const cached = roadGeometryCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAtMs < ROAD_GEOM_TTL_MS) {
    return cached.path;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/${profile}/${coordStr}?overview=full&geometries=geojson`;
    const data = await fetchJsonWithTimeout<{
      routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
    }>(url, 4_500);
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const path: RoutePoint[] = coords.map(([lng, lat]) => ({
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
      }));
      setBoundedCache(roadGeometryCache, cacheKey, { path, fetchedAtMs: Date.now() }, 400);
      return path;
    }
  } catch {
    // Graceful fallback to ordered intermediate stops below
  }

  return points;
}

const PLAN_CACHE_TTL_MS = 30_000;
const tripPlanCache = new Map<string, { result: TripPlanResult; fetchedAtMs: number }>();

export async function planCityTrip(
  cityId: string,
  fromStop: string,
  toStop: string,
  departureTime?: string,
): Promise<TripPlanResult> {
  const system = transitSystemForCity(cityId);
  const fromClean = fromStop.trim();
  const toClean = toStop.trim();
  const cleanTime =
    departureTime && /^\d{2}:\d{2}$/.test(departureTime.trim())
      ? departureTime.trim()
      : null;
  const key = `${system}:${fromClean.toLowerCase()}->${toClean.toLowerCase()}@${cleanTime ?? "now"}`;

  const cached = tripPlanCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < PLAN_CACHE_TTL_MS) {
    return cached.result;
  }

  const buildPlanUrl = (t: string | null) =>
    `https://api.reclaim.city/transit/v1/plan?system=${encodeURIComponent(system)}&from=${encodeURIComponent(fromClean)}&to=${encodeURIComponent(toClean)}${t ? `&time=${encodeURIComponent(t)}` : ""}`;

  let [payload, liveFeed] = await Promise.all([
    fetchJsonWithTimeout<RawPlanPayload>(buildPlanUrl(cleanTime), 10_000),
    getCityLiveFeed(cityId).catch(() => null),
  ]);

  let effectiveTime: string | null = cleanTime ?? payload?.time?.leave_after ?? null;
  let fallbackNote: string | null = null;

  // Automatic daytime fallback: when no explicit time was requested and no buses are running
  // at the current hour (e.g. late night), automatically query the next daytime schedule (08:00 IST)
  if (
    !cleanTime &&
    payload &&
    !payload.error &&
    Array.isArray(payload.options) &&
    payload.options.length === 0
  ) {
    const originalTime = payload.time?.leave_after ?? "this hour";
    const daytimePayload = await fetchJsonWithTimeout<RawPlanPayload>(
      buildPlanUrl("08:00"),
      10_000,
    );
    if (
      daytimePayload &&
      !daytimePayload.error &&
      Array.isArray(daytimePayload.options) &&
      daytimePayload.options.length > 0
    ) {
      payload = daytimePayload;
      effectiveTime = daytimePayload.time?.leave_after ?? "08:00";
      fallbackNote = `No public buses running at ${originalTime} IST — showing next daytime schedule from ${effectiveTime} IST.`;
    }
  }

  if (!payload) {
    return {
      cityId,
      from: null,
      to: null,
      options: [],
      requestedTime: cleanTime,
      effectiveTime,
      fallbackNote: null,
      error: "Route planner is momentarily unreachable. Please try again.",
    };
  }

  if (payload.error || !Array.isArray(payload.options)) {
    return {
      cityId,
      from: null,
      to: null,
      options: [],
      requestedTime: cleanTime,
      effectiveTime,
      fallbackNote: null,
      error: payload.error || "No direct or connecting public bus route found between these stops right now.",
    };
  }

  const fromPlace: TripPlanPlace | null =
    payload.from?.name && typeof payload.from.lat === "number" && typeof payload.from.lon === "number"
      ? { name: payload.from.name, lat: payload.from.lat, lng: payload.from.lon }
      : null;

  const toPlace: TripPlanPlace | null =
    payload.to?.name && typeof payload.to.lat === "number" && typeof payload.to.lon === "number"
      ? { name: payload.to.name, lat: payload.to.lat, lng: payload.to.lon }
      : null;

  // Index live buses by both uppercase route and uppercase vehicle registration
  const liveByRoute = new Map<string, NormalizedLiveBus[]>();
  const liveByVehicle = new Map<string, NormalizedLiveBus>();
  if (liveFeed) {
    for (const b of liveFeed.buses) {
      const rk = b.route.toUpperCase();
      const arr = liveByRoute.get(rk);
      if (arr) arr.push(b);
      else liveByRoute.set(rk, [b]);
      if (b.vehicleLabel) {
        liveByVehicle.set(b.vehicleLabel.toUpperCase(), b);
      }
    }
  }

  const refLat = fromPlace?.lat ?? LIVE_CITY_MAP.get(cityId)?.centerLat ?? 0;
  const refLng = fromPlace?.lng ?? LIVE_CITY_MAP.get(cityId)?.centerLng ?? 0;

  // Sort raw options first and take top 5, then fetch road-following geometry & route live buses in parallel
  const topRawOptions = [...payload.options]
    .sort((a, b) => (a.total_min ?? 999) - (b.total_min ?? 999) || (a.changes ?? 9) - (b.changes ?? 9))
    .slice(0, 5);

  const uniqueRoutes = new Set<string>();
  for (const opt of topRawOptions) {
    for (const leg of opt.legs ?? []) {
      if (leg.bus) uniqueRoutes.add(String(leg.bus).trim());
    }
  }

  const routeMetaEntries = await Promise.all(
    Array.from(uniqueRoutes).map(async (rt) => {
      const meta = await getCachedRouteMeta(system, rt).catch(() => ({
        directions: [],
        liveBuses: [],
        fetchedAtMs: Date.now(),
      }));
      return [rt.toUpperCase(), meta] as const;
    }),
  );
  const routeMetaMap = new Map(routeMetaEntries);

  const collectLegLiveBuses = (
    routeCode: string,
    boardLat: number,
    boardLng: number,
  ): NormalizedLiveBus[] => {
    const byId = new Map<string, NormalizedLiveBus>();
    const meta = routeMetaMap.get(routeCode.toUpperCase());

    // 1. Live buses reported directly by /transit/v1/route (works across ALL cities including Bengaluru BMTC!)
    for (const raw of isFeedOutdated(cityId, liveFeed) ? [] : (meta?.liveBuses ?? [])) {
      if (typeof raw.lat !== "number" || typeof raw.lon !== "number") continue;
      const reg = String(raw.bus ?? "").trim();
      if (!reg) continue;
      const feedMatch = liveByVehicle.get(reg.toUpperCase());
      if (feedMatch) {
        // Inherit 60fps road-snapped track from liveFeed while displaying the public routeCode
        byId.set(feedMatch.id, { ...feedMatch, route: routeCode });
      } else {
        const ageSec =
          typeof raw.fix_age_s === "number" && Number.isFinite(raw.fix_age_s)
            ? Math.max(0, Math.round(raw.fix_age_s))
            : 15;
        const id = `${cityId}:${reg}`;
        byId.set(id, {
          id,
          cityId,
          route: routeCode,
          vehicleLabel: reg,
          lat: Number(raw.lat.toFixed(5)),
          lng: Number(raw.lon.toFixed(5)),
          bearing: typeof raw.bearing === "number" ? Math.round(raw.bearing) : null,
          speedKmh: typeof raw.speed_kmh === "number" ? Math.round(raw.speed_kmh) : null,
          status: raw.status === "STOPPED_AT" ? "stopped" : "moving",
          wheelchairAccessible: false,
          routeTracked: false,
          track: [{ lat: Number(raw.lat.toFixed(5)), lng: Number(raw.lon.toFixed(5)) }],
          updatedSecondsAgo: ageSec,
          timestamp: new Date(Date.now() - ageSec * 1000).toISOString(),
        });
      }
    }

    // 2. Also include any buses directly matched by public route number in liveFeed
    for (const b of liveByRoute.get(routeCode.toUpperCase()) ?? []) {
      if (!byId.has(b.id)) {
        byId.set(b.id, b);
      }
    }

    // Sort closest to the boarding stop first so liveBuses[0] is the best approaching bus
    return Array.from(byId.values())
      .sort((a, b) => {
        const da = (a.lat - boardLat) ** 2 + (a.lng - boardLng) ** 2;
        const db = (b.lat - boardLat) ** 2 + (b.lng - boardLng) ** 2;
        return da - db;
      })
      .slice(0, 40);
  };

  const options: TripPlanOption[] = await Promise.all(
    topRawOptions.map(async (opt): Promise<TripPlanOption> => {
      const rawLegs = opt.legs ?? [];
      const builtLegs: TripPlanLeg[] = await Promise.all(
        rawLegs.map(async (leg): Promise<TripPlanLeg> => {
          if (leg.bus) {
            const routeCode = String(leg.bus).trim();
            const meta = routeMetaMap.get(routeCode.toUpperCase());
            const dirs = meta?.directions ?? [];
            const stops = sliceLegStops(
              dirs,
              leg.board_stop_id ?? null,
              leg.board ?? null,
              leg.alight_stop_id ?? null,
              leg.alight ?? null,
              leg.towards ?? null,
            );
            const boardLat = stops[0]?.lat ?? refLat;
            const boardLng = stops[0]?.lng ?? refLng;
            let legLiveBuses = collectLegLiveBuses(routeCode, boardLat, boardLng);
            const otherRoutes = Array.isArray(leg.other_routes_same_stretch)
              ? leg.other_routes_same_stretch.slice(0, 6)
              : [];

            // If the scheduled primary route has 0 live buses right now, check the top same-stretch
            // alternative routes so the user sees real live buses currently operating that exact stretch
            if (legLiveBuses.length === 0 && otherRoutes.length > 0) {
              const altCandidates = otherRoutes.slice(0, 3);
              await Promise.all(
                altCandidates.map(async (altRt) => {
                  const altKey = altRt.toUpperCase();
                  if (!routeMetaMap.has(altKey)) {
                    const altMeta = await getCachedRouteMeta(system, altRt).catch(() => ({
                      directions: [],
                      liveBuses: [],
                      fetchedAtMs: Date.now(),
                    }));
                    routeMetaMap.set(altKey, altMeta);
                  }
                }),
              );
              const altMap = new Map<string, NormalizedLiveBus>();
              for (const altRt of altCandidates) {
                for (const b of collectLegLiveBuses(altRt, boardLat, boardLng)) {
                  if (!altMap.has(b.id)) altMap.set(b.id, b);
                }
              }
              legLiveBuses = Array.from(altMap.values())
                .sort((a, b) => {
                  const da = (a.lat - boardLat) ** 2 + (a.lng - boardLng) ** 2;
                  const db = (b.lat - boardLat) ** 2 + (b.lng - boardLng) ** 2;
                  return da - db;
                })
                .slice(0, 40);
            }
            const bestBus = legLiveBuses[0] ?? null;

            const stopCoords: RoutePoint[] = stops.map((s) => ({ lat: s.lat, lng: s.lng }));
            const path =
              stopCoords.length >= 2
                ? await snapWaypointsToRoad(stopCoords, "driving")
                : fromPlace && toPlace
                  ? await snapWaypointsToRoad(
                      [
                        { lat: fromPlace.lat, lng: fromPlace.lng },
                        { lat: toPlace.lat, lng: toPlace.lng },
                      ],
                      "driving",
                    )
                  : [];

            return {
              kind: "bus",
              route: routeCode,
              towards: leg.towards?.trim() || null,
              boardStop: leg.board?.trim() || null,
              alightStop: leg.alight?.trim() || null,
              boardAt: leg.board_at?.trim() || null,
              arriveAt: leg.arrive_at?.trim() || null,
              stopsCount: typeof leg.stops === "number" ? leg.stops : null,
              walkMin: null,
              walkMeters: null,
              otherRoutes,
              liveBusesOnRoute: legLiveBuses.length,
              liveBusId: bestBus?.id ?? null,
              liveVehicleLabel: bestBus?.vehicleLabel ?? null,
              liveLat: bestBus?.lat ?? null,
              liveLng: bestBus?.lng ?? null,
              liveBuses: legLiveBuses,
              path,
              stops,
            };
          }
          return {
            kind: "walk",
            route: null,
            towards: null,
            boardStop: null,
            alightStop: null,
            boardAt: null,
            arriveAt: null,
            stopsCount: null,
            walkMin: typeof leg.walk_min === "number" ? Math.round(leg.walk_min) : null,
            walkMeters: typeof leg.walk_m === "number" ? Math.round(leg.walk_m) : null,
            otherRoutes: [],
            liveBusesOnRoute: 0,
            liveBusId: null,
            liveVehicleLabel: null,
            liveLat: null,
            liveLng: null,
            liveBuses: [],
            path: [],
            stops: [],
          };
        }),
      );

      // Connect walk legs smoothly along streets between adjacent bus stops / origin / destination
      for (let i = 0; i < builtLegs.length; i++) {
        if (builtLegs[i].kind !== "walk") continue;
        const prevLeg = i > 0 ? builtLegs[i - 1] : null;
        const nextLeg = i < builtLegs.length - 1 ? builtLegs[i + 1] : null;
        const startPt: RoutePoint | null =
          prevLeg && prevLeg.path.length > 0
            ? prevLeg.path[prevLeg.path.length - 1]
            : fromPlace
              ? { lat: fromPlace.lat, lng: fromPlace.lng }
              : null;
        const endPt: RoutePoint | null =
          nextLeg && nextLeg.path.length > 0
            ? nextLeg.path[0]
            : toPlace
              ? { lat: toPlace.lat, lng: toPlace.lng }
              : null;
        if (startPt && endPt) {
          builtLegs[i].path = await snapWaypointsToRoad([startPt, endPt], "foot");
        }
      }

      return {
        label: opt.label?.trim() || null,
        leave: String(opt.leave ?? ""),
        arrive: String(opt.arrive ?? ""),
        totalMin: Math.max(1, Math.round(opt.total_min ?? 0)),
        rideMin: Math.max(0, Math.round(opt.ride_min ?? 0)),
        walkMin: Math.max(0, Math.round(opt.walk_min ?? 0)),
        waitMin: Math.max(0, Math.round(opt.wait_min ?? 0)),
        changes: Math.max(0, Math.round(opt.changes ?? 0)),
        legs: builtLegs,
      };
    }),
  );

  // Prioritize options with active live buses right now, then strictly fastest total time & fewest transfers
  options.sort((a, b) => {
    const aLive = a.legs.some((l) => l.kind === "bus" && l.liveBuses.length > 0) ? 1 : 0;
    const bLive = b.legs.some((l) => l.kind === "bus" && l.liveBuses.length > 0) ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return a.totalMin - b.totalMin || a.changes - b.changes;
  });

  const result: TripPlanResult = {
    cityId,
    from: fromPlace,
    to: toPlace,
    options,
    requestedTime: cleanTime,
    effectiveTime,
    fallbackNote,
    error:
      options.length === 0
        ? cleanTime
          ? `No public bus routes scheduled between these stops around ${cleanTime} IST. Try another departure time.`
          : "No public bus routes found between these stops."
        : null,
  };

  setBoundedCache(tripPlanCache, key, { result, fetchedAtMs: Date.now() }, 300);
  return result;
}
