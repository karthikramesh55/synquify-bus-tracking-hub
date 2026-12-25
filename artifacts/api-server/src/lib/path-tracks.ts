/**
 * Road-following tracks for feeds that only report GPS fixes. Each moving bus is
 * placed on its GTFS route shape and projected forward at its reported speed, in
 * the same 5-second-step format the route-tracked cities use. Estimates only.
 */
import { download, parseCsv, unzipEntry } from "./gtfs-static";
import { logger } from "./logger";

const GTFS_ZIPS: Record<string, string> = {
  ahmedabad: "ahmedabad",
  telangana: "tgsrtc",
  andhra: "apsrtc",
  chandigarh: "tricity",
};

const TTL_MS = 6 * 60 * 60_000;
const STEP_SEC = 5;
const STEPS = 12;

interface Geometry {
  shapes: Map<string, Float32Array>; // lat, lng pairs
  tripShape: Map<string, string>;
  routeShapes: Map<string, Set<string>>; // public route number -> shape ids
}

async function load(slug: string): Promise<Geometry> {
  const zip = await download(`https://maps.reclaim.city/gtfs/${slug}.zip`);
  const routeName = new Map(
    parseCsv(unzipEntry(zip, "routes.txt")).map((r) => [
      r.route_id,
      // Match the public labels: AMTS "51T-D-TL" is shown as "51T".
      r.route_short_name.replace(/-(U|D)(-[A-Z0-9]{1,4})?$/i, "").trim().toUpperCase(),
    ]),
  );
  const tripShape = new Map<string, string>();
  const routeShapes = new Map<string, Set<string>>();
  for (const t of parseCsv(unzipEntry(zip, "trips.txt"))) {
    if (!t.shape_id) continue;
    tripShape.set(t.trip_id, t.shape_id);
    const name = routeName.get(t.route_id) ?? "";
    if (!routeShapes.has(name)) routeShapes.set(name, new Set());
    routeShapes.get(name)!.add(t.shape_id);
  }

  // shapes.txt is large, so scan it line by line (points are grouped and ordered).
  const shapes = new Map<string, Float32Array>();
  const text = unzipEntry(zip, "shapes.txt");
  let pos = text.indexOf("\n");
  const head = text.slice(0, pos).replace(/^\uFEFF/, "").trim().split(",");
  const idCol = head.indexOf("shape_id");
  const latCol = head.indexOf("shape_pt_lat");
  const lngCol = head.indexOf("shape_pt_lon");
  let id = "";
  let pts: number[] = [];
  const flush = () => {
    if (pts.length >= 4) shapes.set(id, Float32Array.from(pts));
    pts = [];
  };
  while (pos >= 0) {
    const next = text.indexOf("\n", pos + 1);
    const cells = text.slice(pos + 1, next < 0 ? undefined : next).split(",");
    pos = next;
    if (cells.length < 3) continue;
    if (cells[idCol] !== id) {
      flush();
      id = cells[idCol];
    }
    pts.push(Number(cells[latCol]), Number(cells[lngCol]));
  }
  flush();
  return { shapes, tripShape, routeShapes };
}

const cache = new Map<string, { data: Geometry | null; at: number; loading: boolean }>();

/** Never blocks a live request: returns what is loaded and refreshes in the background. */
function geometry(slug: string): Geometry | null {
  const entry = cache.get(slug) ?? { data: null, at: 0, loading: false };
  cache.set(slug, entry);
  if (!entry.loading && Date.now() - entry.at > TTL_MS) {
    entry.loading = true;
    load(slug)
      .then((data) => {
        entry.data = data;
        entry.at = Date.now();
      })
      .catch((err) => {
        entry.at = Date.now() - TTL_MS + 60_000; // retry in a minute
        logger.warn({ err, slug }, "Failed to load route shapes");
      })
      .finally(() => {
        entry.loading = false;
      });
  }
  return entry.data;
}

interface Match { shape: Float32Array; seg: number; frac: number; score: number }

function match(shape: Float32Array, lat: number, lng: number, bearing: number | null): Match | null {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 111_320;
  const hx = bearing == null ? 0 : Math.sin((bearing * Math.PI) / 180);
  const hy = bearing == null ? 0 : Math.cos((bearing * Math.PI) / 180);
  let best: Match | null = null;
  for (let i = 0; i + 3 < shape.length; i += 2) {
    const ax = (shape[i + 1] - lng) * kx;
    const ay = (shape[i] - lat) * ky;
    const dx = (shape[i + 3] - lng) * kx - ax;
    const dy = (shape[i + 2] - lat) * ky - ay;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;
    const frac = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len)));
    const dist = Math.hypot(ax + dx * frac, ay + dy * frac);
    if (dist > 100) continue;
    const align = bearing == null ? 0 : (dx * hx + dy * hy) / len;
    if (bearing != null && align < 0) continue; // never run a bus backwards
    const score = dist - align * 30;
    if (!best || score < best.score) best = { shape, seg: i, frac, score };
  }
  return best;
}

/** Points at each requested distance (metres, ascending) ahead of the matched position. */
function walk(m: Match, distances: number[]): Array<{ lat: number; lng: number }> {
  const { shape } = m;
  let i = m.seg;
  let lat = shape[i] + (shape[i + 2] - shape[i]) * m.frac;
  let lng = shape[i + 1] + (shape[i + 3] - shape[i + 1]) * m.frac;
  let travelled = 0;
  return distances.map((target) => {
    while (i + 3 < shape.length) {
      const d = Math.hypot(
        (shape[i + 2] - lat) * 111_320,
        (shape[i + 3] - lng) * 111_320 * Math.cos((lat * Math.PI) / 180),
      );
      if (travelled + d >= target && d > 0) {
        const f = (target - travelled) / d;
        lat += (shape[i + 2] - lat) * f;
        lng += (shape[i + 3] - lng) * f;
        travelled = target;
        break;
      }
      travelled += d;
      lat = shape[i + 2];
      lng = shape[i + 3];
      i += 2;
    }
    return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
  });
}

export interface TrackableBus {
  id: string;
  route: string;
  lat: number;
  lng: number;
  bearing: number | null;
  speedKmh: number | null;
  status: "moving" | "stopped";
  routeTracked: boolean;
  track: Array<{ lat: number; lng: number }>;
  timestamp: string;
}

export function attachPathTracks(
  cityId: string,
  buses: TrackableBus[],
  tripByBusId: Map<string, string>,
  snapshotSec: number,
): void {
  const slug = GTFS_ZIPS[cityId];
  const geo = slug ? geometry(slug) : null;
  if (!geo) return;

  for (const bus of buses) {
    if (bus.status !== "moving" || !bus.speedKmh) continue;
    const tripShape = geo.tripShape.get(tripByBusId.get(bus.id) ?? "");
    const candidates = tripShape ? [tripShape] : [...(geo.routeShapes.get(bus.route.toUpperCase()) ?? [])];
    let best: Match | null = null;
    for (const shapeId of candidates) {
      const shape = geo.shapes.get(shapeId);
      const found = shape ? match(shape, bus.lat, bus.lng, bus.bearing) : null;
      if (found && (!best || found.score < best.score)) best = found;
    }
    if (!best) continue;

    const metresPerSec = bus.speedKmh / 3.6;
    const fixAge = Math.max(0, Math.min(60, snapshotSec - Date.parse(bus.timestamp) / 1000));
    // Project slightly slower than reported, so buses rarely overshoot.
    const distances = Array.from(
      { length: STEPS + 1 },
      (_, k) => metresPerSec * 0.85 * (fixAge + k * STEP_SEC),
    );
    bus.track = walk(best, distances);
    bus.routeTracked = true;
  }
}
