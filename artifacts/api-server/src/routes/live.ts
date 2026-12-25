import { Router, type IRouter, type Request, type Response } from "express";
import {
  ListLiveBusesQueryParams,
  ListLiveRoutesQueryParams,
  GetLiveBusJourneyQueryParams,
  SearchLiveStopsQueryParams,
  GetLiveStopBusesQueryParams,
  PlanLiveTripQueryParams,
} from "@workspace/api-zod";
import {
  LIVE_CITIES,
  LIVE_CITY_MAP,
  getCityLiveFeed,
  getBusJourney,
  searchCityStops,
  getStopServingBuses,
  planCityTrip,
  type NormalizedLiveBus,
} from "../lib/live-feeds";
import { checkApiRateLimit } from "../lib/privacy";

const router: IRouter = Router();

const MAX_RETURNED_BUSES = 140;

router.use("/live", (req: Request, res: Response, next) => {
  const expensive = req.path === "/plan-trip" || req.path === "/bus-journey";
  const limit = checkApiRateLimit(req, expensive);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    res.status(429).json({ error: "Too many requests. Please wait a minute and try again." });
    return;
  }
  next();
});

/**
 * GET /api/live/cities
 * Returns only cities with verified, open, real-time GTFS-RT bus GPS feeds.
 */
router.get("/live/cities", (_req: Request, res: Response) => {
  // Always revalidate, so newly added cities appear on the next page load.
  res.setHeader("Cache-Control", "no-cache");
  res.json(
    LIVE_CITIES.map((c) => ({
      id: c.id,
      name: c.name,
      operator: c.operator,
      state: c.state,
      centerLat: c.centerLat,
      centerLng: c.centerLng,
      defaultZoom: c.defaultZoom,
      feedProvider: c.feedProvider,
    })),
  );
});

/**
 * GET /api/live/buses
 * Returns real-time GTFS-RT bus positions for a supported live-feed city.
 * Supports optional ?city=, ?route=, ?status=, and viewport bounds filtering.
 */
router.get("/live/buses", async (req: Request, res: Response) => {
  try {
    const parsed = ListLiveBusesQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
      route: req.query.route ? String(req.query.route) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      minLat: req.query.minLat != null ? Number(req.query.minLat) : undefined,
      maxLat: req.query.maxLat != null ? Number(req.query.maxLat) : undefined,
      minLng: req.query.minLng != null ? Number(req.query.minLng) : undefined,
      maxLng: req.query.maxLng != null ? Number(req.query.maxLng) : undefined,
    });

    if (!parsed.success) {
      res.status(400).json({ error: "Invalid query parameters." });
      return;
    }

    const cityId = (parsed.data.city || "chennai").toLowerCase();
    const city = LIVE_CITY_MAP.get(cityId);
    if (!city) {
      res.status(400).json({
        error: `City "${cityId}" does not have an open real-time GPS feed. Use /crowdsource to contribute reports for new cities.`,
      });
      return;
    }

    const feed = await getCityLiveFeed(city.id);
    const routeSet = new Set<string>();
    for (const b of feed.buses) {
      if (b.route) routeSet.add(b.route);
    }

    const { route, q, status, minLat, maxLat, minLng, maxLng } = parsed.data;
    if ((q && q.length > 40) || (route && route.length > 160)) {
      res.status(400).json({ error: "Search query is too long." });
      return;
    }
    const searchTerm = q?.trim().toLowerCase() ?? "";
    const hasBounds =
      minLat != null && maxLat != null && minLng != null && maxLng != null;

    let filtered: NormalizedLiveBus[] = feed.buses;
    if (route) {
      const normRoute = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
      const compactRoute = (s: string) => s.trim().toLowerCase().replace(/\s+/g, "");
      const rawTargets = route
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
      const targets = new Set(rawTargets.map(normRoute));
      const compactTargets = new Set(rawTargets.map(compactRoute));
      if (targets.size > 0) {
        filtered = filtered.filter(
          (b) =>
            targets.has(normRoute(b.route)) ||
            compactTargets.has(compactRoute(b.route)),
        );
      }
    }
    if (searchTerm) {
      filtered = filtered.filter(
        (b) =>
          b.route.toLowerCase().includes(searchTerm) ||
          b.vehicleLabel.toLowerCase().includes(searchTerm),
      );
    }
    if (status) {
      filtered = filtered.filter((b) => b.status === status);
    }
    // Only apply viewport bounds when NOT searching for a specific bus/route across the city
    if (hasBounds && !searchTerm && !route) {
      filtered = filtered.filter(
        (b) =>
          b.lat >= minLat &&
          b.lat <= maxLat &&
          b.lng >= minLng &&
          b.lng <= maxLng,
      );
    }

    // Prioritize exact search matches, then freshest moving buses closest to viewport/city center
    const refLat = hasBounds ? (minLat + maxLat) / 2 : city.centerLat;
    const refLng = hasBounds ? (minLng + maxLng) / 2 : city.centerLng;

    const sorted = [...filtered].sort((a, b) => {
      if (searchTerm) {
        const score = (bus: NormalizedLiveBus) => {
          const r = bus.route.toLowerCase();
          const v = bus.vehicleLabel.toLowerCase();
          if (r === searchTerm || v === searchTerm) return 0;
          if (r.startsWith(searchTerm) || v.startsWith(searchTerm)) return 1;
          return 2;
        };
        const diff = score(a) - score(b);
        if (diff !== 0) return diff;
      }
      // Prioritize actively route-tracked buses so visible markers follow real road geometry
      if (a.routeTracked !== b.routeTracked) return a.routeTracked ? -1 : 1;
      const ageBucketA = Math.floor(a.updatedSecondsAgo / 30);
      const ageBucketB = Math.floor(b.updatedSecondsAgo / 30);
      if (ageBucketA !== ageBucketB) return ageBucketA - ageBucketB;
      const distA = (a.lat - refLat) ** 2 + (a.lng - refLng) ** 2;
      const distB = (b.lat - refLat) ** 2 + (b.lng - refLng) ** 2;
      return distA - distB;
    });

    const buses = sorted.slice(0, MAX_RETURNED_BUSES);

    res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=30");
    res.json({
      city: {
        id: city.id,
        name: city.name,
        operator: city.operator,
        state: city.state,
        centerLat: city.centerLat,
        centerLng: city.centerLng,
        defaultZoom: city.defaultZoom,
        feedProvider: city.feedProvider,
      },
      buses,
      totalLiveInCity: feed.buses.length,
      returnedCount: buses.length,
      activeRoutesCount: routeSet.size,
      snapshotEpochSec: feed.snapshotEpochSec,
      stepSec: feed.stepSec,
      fetchedAt: feed.fetchedAtIso,
      attribution: "Live route-tracked public bus telemetry via Reclaim City (maps.reclaim.city)",
    });
  } catch (err) {
    req.log.error({ err }, "Failed to serve live GTFS-RT buses");
    res.status(502).json({
      error: "Live transit feed is temporarily unreachable. Please retry shortly.",
    });
  }
});

/**
 * GET /api/live/routes
 * Returns active routes for a supported live-feed city sorted by live vehicle count.
 */
router.get("/live/routes", async (req: Request, res: Response) => {
  try {
    const parsed = ListLiveRoutesQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
    });
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid city parameter." });
      return;
    }

    const cityId = (parsed.data.city || "chennai").toLowerCase();
    const city = LIVE_CITY_MAP.get(cityId);
    if (!city) {
      res.status(400).json({ error: "Unsupported live-feed city." });
      return;
    }

    const feed = await getCityLiveFeed(city.id);
    const byRoute = new Map<
      string,
      {
        activeBuses: number;
        movingBuses: number;
        stoppedBuses: number;
        freshestSecondsAgo: number;
      }
    >();

    for (const bus of feed.buses) {
      const existing = byRoute.get(bus.route);
      if (!existing) {
        byRoute.set(bus.route, {
          activeBuses: 1,
          movingBuses: bus.status === "moving" ? 1 : 0,
          stoppedBuses: bus.status === "stopped" ? 1 : 0,
          freshestSecondsAgo: bus.updatedSecondsAgo,
        });
      } else {
        existing.activeBuses += 1;
        if (bus.status === "moving") existing.movingBuses += 1;
        else existing.stoppedBuses += 1;
        existing.freshestSecondsAgo = Math.min(
          existing.freshestSecondsAgo,
          bus.updatedSecondsAgo,
        );
      }
    }

    const routes = Array.from(byRoute.entries())
      .map(([route, stats]) => ({
        route,
        ...stats,
      }))
      .sort((a, b) => b.activeBuses - a.activeBuses || a.freshestSecondsAgo - b.freshestSecondsAgo)
      .slice(0, 120);

    res.setHeader("Cache-Control", "public, max-age=20, stale-while-revalidate=60");
    res.json(routes);
  } catch (err) {
    req.log.error({ err }, "Failed to list live routes");
    res.status(502).json({ error: "Unable to load live routes." });
  }
});

/**
 * GET /api/live/bus-journey
 * Resolves a bus's real route, ordered stops, and real-time covered/remaining progress.
 */
router.get("/live/bus-journey", async (req: Request, res: Response) => {
  try {
    const parsed = GetLiveBusJourneyQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
      bus: req.query.bus ? String(req.query.bus) : undefined,
      route: req.query.route ? String(req.query.route) : undefined,
      lat: req.query.lat != null ? Number(req.query.lat) : undefined,
      lng: req.query.lng != null ? Number(req.query.lng) : undefined,
      bearing: req.query.bearing != null ? Number(req.query.bearing) : undefined,
    });

    if (!parsed.success) {
      res.status(400).json({ error: "Invalid public bus journey query parameters." });
      return;
    }

    if (parsed.data.bus.length > 40 || (parsed.data.route && parsed.data.route.length > 40)) {
      res.status(400).json({ error: "Public bus or route identifier is too long." });
      return;
    }

    const cityId = parsed.data.city.toLowerCase();
    if (!LIVE_CITY_MAP.has(cityId)) {
      res.status(400).json({ error: "Unsupported live-feed city." });
      return;
    }

    const journey = await getBusJourney({
      cityId,
      vehicleLabel: parsed.data.bus,
      route: parsed.data.route,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      bearing: parsed.data.bearing ?? null,
    });

    res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=20");
    res.json(journey);
  } catch (err) {
    req.log.error({ err }, "Failed to compute bus journey stops");
    res.status(502).json({ error: "Unable to load route stops right now." });
  }
});

/**
 * GET /api/live/stops
 * Searches transit stops by name in a supported live-feed city.
 */
router.get("/live/stops", async (req: Request, res: Response) => {
  try {
    const parsed = SearchLiveStopsQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
    });
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid stop search parameters." });
      return;
    }

    const cityId = parsed.data.city.toLowerCase();
    if (!LIVE_CITY_MAP.has(cityId)) {
      res.status(400).json({ error: "Unsupported live-feed city." });
      return;
    }

    const q = parsed.data.q.trim();
    if (q.length > 60) {
      res.status(400).json({ error: "Stop search query is too long." });
      return;
    }

    const stops = await searchCityStops(cityId, q);
    res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
    res.json(stops);
  } catch (err) {
    req.log.error({ err }, "Failed to search live stops");
    res.status(502).json({ error: "Unable to search stops right now." });
  }
});

/**
 * GET /api/live/stop-buses
 * Lists routes and live buses serving a specific transit stop.
 */
router.get("/live/stop-buses", async (req: Request, res: Response) => {
  try {
    const parsed = GetLiveStopBusesQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
      stop: req.query.stop ? String(req.query.stop) : undefined,
    });
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid stop public buses parameters." });
      return;
    }

    const cityId = parsed.data.city.toLowerCase();
    if (!LIVE_CITY_MAP.has(cityId)) {
      res.status(400).json({ error: "Unsupported live-feed city." });
      return;
    }

    const stop = parsed.data.stop.trim();
    if (!stop || stop.length > 100) {
      res.status(400).json({ error: "Invalid stop identifier." });
      return;
    }

    const result = await getStopServingBuses(cityId, stop);
    res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=20");
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to load buses serving stop");
    res.status(502).json({ error: "Unable to load public buses serving this stop." });
  }
});

/**
 * GET /api/live/plan-trip
 * Computes the fastest bus routes between a source stop and destination stop,
 * enriched with the closest live GPS bus currently operating each recommended route.
 */
router.get("/live/plan-trip", async (req: Request, res: Response) => {
  try {
    const parsed = PlanLiveTripQueryParams.safeParse({
      city: req.query.city ? String(req.query.city) : undefined,
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
      time: req.query.time ? String(req.query.time) : undefined,
    });
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid trip planning parameters." });
      return;
    }

    const cityId = parsed.data.city.toLowerCase();
    if (!LIVE_CITY_MAP.has(cityId)) {
      res.status(400).json({ error: "Unsupported live-feed city." });
      return;
    }

    const from = parsed.data.from.trim();
    const to = parsed.data.to.trim();
    const time = parsed.data.time?.trim();
    if (!from || !to || from.length > 100 || to.length > 100) {
      res.status(400).json({ error: "Please provide valid source and destination stops." });
      return;
    }
    if (time && !/^\d{2}:\d{2}$/.test(time)) {
      res.status(400).json({ error: "Departure time must be in HH:MM format." });
      return;
    }

    const result = await planCityTrip(cityId, from, to, time);
    res.setHeader("Cache-Control", "public, max-age=20, stale-while-revalidate=40");
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to plan trip");
    res.status(502).json({ error: "Unable to plan route right now." });
  }
});

/**
 * GET /api/summary
 * Returns platform-wide open-feed summary metadata.
 */
router.get("/summary", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  res.json({
    liveCitiesCount: LIVE_CITIES.length,
    crowdsourceCitiesCount: 0,
    activeCrowdsourcedCheckins: 0,
    totalPledges: 0,
    ttlMinutes: 0,
    gridPrecisionMeters: 0,
    lastUpdatedAt: new Date().toISOString(),
  });
});

export default router;
