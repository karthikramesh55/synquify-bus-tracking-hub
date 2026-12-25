/**
 * Static GTFS support using Reclaim City's published zips.
 * 1. Public route names for feeds that only carry internal route IDs.
 * 2. Gurugram, which Reclaim City's transit API does not cover: answers the same
 *    /buses, /route, /stops, /departures and /plan shapes from the timetable.
 */
import { inflateRawSync } from "node:zlib";

const TTL_MS = 6 * 60 * 60_000;
const IST_MS = 5.5 * 60 * 60_000;
const HEADERS = { "User-Agent": "Synquify/0.4 (open-transit-map)" };

function cached<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | null = null;
  let at = 0;
  return () => {
    if (!value || Date.now() - at > TTL_MS) {
      at = Date.now();
      value = load().catch((err) => {
        value = null;
        throw err;
      });
    }
    return value;
  };
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GTFS download HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function unzipEntry(zip: Buffer, name: string): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("Invalid zip");
  let p = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const nameLen = zip.readUInt16LE(p + 28);
    if (zip.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const local = zip.readUInt32LE(p + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(p + 20));
      return (zip.readUInt16LE(p + 10) === 8 ? inflateRawSync(data) : data).toString("utf8");
    }
    p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  throw new Error(`Missing ${name} in GTFS zip`);
}

function parseCsv(text: string): Array<Record<string, string>> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const split = (line: string) => {
    if (!line.includes('"')) return line.split(",");
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') cur += line[++i];
        else quoted = !quoted;
      } else if (c === "," && !quoted) {
        out.push(cur);
        cur = "";
      } else cur += c;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0] ?? "");
  return lines.slice(1).map((l) => {
    const cells = split(l);
    return Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ""]));
  });
}

const routeNameLoaders = new Map<string, () => Promise<Map<string, string>>>();

export function getGtfsRouteNames(slug: string): Promise<Map<string, string>> {
  let loader = routeNameLoaders.get(slug);
  if (!loader) {
    loader = cached(async () => {
      const zip = await download(`https://maps.reclaim.city/gtfs/${slug}.zip`);
      return new Map(
        parseCsv(unzipEntry(zip, "routes.txt")).map((r) => [r.route_id, r.route_short_name]),
      );
    });
    routeNameLoaders.set(slug, loader);
  }
  return loader();
}

// ── Route stops fallback (routes the transit API has no timetable for) ─────────

const zipLoaders = new Map<string, () => Promise<Buffer>>();

/**
 * Stops for one public route number, read on demand from the GTFS zip. The
 * statewide stop_times.txt is too large to index in memory, so it is scanned.
 */
export async function getGtfsRoute(slug: string, code: string) {
  let loader = zipLoaders.get(slug);
  if (!loader) {
    loader = cached(() => download(`https://maps.reclaim.city/gtfs/${slug}.zip`));
    zipLoaders.set(slug, loader);
  }
  const zip = await loader();
  const routeIds = new Set(
    parseCsv(unzipEntry(zip, "routes.txt"))
      .filter((r) => r.route_short_name.toUpperCase() === code.toUpperCase())
      .map((r) => r.route_id),
  );
  if (routeIds.size === 0) return null;

  const trips = new Map(
    parseCsv(unzipEntry(zip, "trips.txt"))
      .filter((t) => routeIds.has(t.route_id))
      .map((t) => [t.trip_id, t]),
  );
  const calls = new Map<string, Array<{ id: string; min: number; seq: number }>>();
  const text = unzipEntry(zip, "stop_times.txt");
  let pos = text.indexOf("\n");
  const head = text.slice(0, pos).replace(/^\uFEFF/, "").trim().split(",");
  const [tripCol, depCol, stopCol, seqCol] = [
    "trip_id",
    "departure_time",
    "stop_id",
    "stop_sequence",
  ].map((h) => head.indexOf(h));
  while (pos >= 0) {
    const next = text.indexOf("\n", pos + 1);
    const cells = text.slice(pos + 1, next < 0 ? undefined : next).split(",");
    pos = next;
    if (!trips.has(cells[tripCol])) continue;
    if (!calls.has(cells[tripCol])) calls.set(cells[tripCol], []);
    calls
      .get(cells[tripCol])!
      .push({ id: cells[stopCol], min: toMin(cells[depCol]), seq: Number(cells[seqCol]) });
  }

  // One direction per route variant and direction: its longest trip.
  const best = new Map<string, string>();
  for (const [tripId, list] of calls) {
    const t = trips.get(tripId)!;
    const key = `${t.route_id}:${t.direction_id}`;
    if (list.length > (calls.get(best.get(key) ?? "")?.length ?? 0)) best.set(key, tripId);
  }
  const stops = new Map(
    parseCsv(unzipEntry(zip, "stops.txt")).map((s) => [s.stop_id, s]),
  );
  const directions = [...best.values()].map((tripId) => {
    const list = calls.get(tripId)!.sort((a, b) => a.seq - b.seq);
    return {
      towards: trips.get(tripId)!.trip_headsign,
      run_min: list[list.length - 1].min - list[0].min,
      stops: list.map((c) => ({
        id: c.id,
        name: stops.get(c.id)?.stop_name,
        lat: Number(stops.get(c.id)?.stop_lat),
        lon: Number(stops.get(c.id)?.stop_lon),
        min_from_start: c.min - list[0].min,
      })),
    };
  });
  return directions.length ? { route: code, directions } : null;
}

// ── Gurugram ─────────────────────────────────────────────────────────────────

interface Stop { id: string; name: string; lat: number; lon: number }
interface Call { stop: Stop; min: number; seq: number }
interface Trip { id: string; route: string; towards: string; dir: string; service: string; calls: Call[] }

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

const loadGurugram = cached(async () => {
  const zip = await download("https://maps.reclaim.city/gtfs/gurugram.zip");
  const read = (f: string) => parseCsv(unzipEntry(zip, f));
  const routes = new Map(read("routes.txt").map((r) => [r.route_id, r.route_short_name]));
  const stops = new Map<string, Stop>(
    read("stops.txt").map((s) => [
      s.stop_id,
      { id: s.stop_id, name: s.stop_name.trim(), lat: Number(s.stop_lat), lon: Number(s.stop_lon) },
    ]),
  );
  const trips = new Map<string, Trip>(
    read("trips.txt").map((t) => [
      t.trip_id,
      {
        id: t.trip_id,
        route: routes.get(t.route_id) ?? t.route_id,
        towards: t.trip_headsign,
        dir: t.direction_id,
        service: t.service_id,
        calls: [],
      },
    ]),
  );
  for (const st of read("stop_times.txt")) {
    const stop = stops.get(st.stop_id);
    const trip = trips.get(st.trip_id);
    if (stop && trip) {
      trip.calls.push({ stop, min: toMin(st.departure_time), seq: Number(st.stop_sequence) });
    }
  }
  const byName = new Map<string, Array<{ trip: Trip; i: number }>>();
  for (const trip of trips.values()) {
    trip.calls.sort((a, b) => a.seq - b.seq);
    trip.calls.forEach((c, i) => {
      const key = norm(c.stop.name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key)!.push({ trip, i });
    });
  }
  const calendar = new Map(read("calendar.txt").map((c) => [c.service_id, c]));
  return { stops, trips, byName, calendar };
});

type Network = Awaited<ReturnType<typeof loadGurugram>>;

interface Vehicle {
  trip?: { tripId?: string };
  position?: { latitude?: number; longitude?: number; bearing?: number; speed?: number };
  vehicle?: { label?: string };
  timestamp?: string;
  currentStopSequence?: number;
  currentStatus?: string;
}

async function vehicles(): Promise<Vehicle[]> {
  const res = await fetch("https://maps.reclaim.city/gurugram/rt/vehicle_positions.json", {
    headers: HEADERS,
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { entity?: Array<{ vehicle?: Vehicle }> };
  const nowSec = Date.now() / 1000;
  return (data.entity ?? [])
    .flatMap((e) => (e.vehicle ? [e.vehicle] : []))
    .filter((v) => nowSec - Number(v.timestamp ?? 0) <= 900);
}

function livePoint(v: Vehicle) {
  return {
    bus: v.vehicle?.label ?? "",
    lat: v.position?.latitude,
    lon: v.position?.longitude,
    bearing: v.position?.bearing,
    speed_kmh: v.position?.speed != null ? Math.round(v.position.speed * 3.6) : undefined,
    fix_age_s: Math.max(0, Math.round(Date.now() / 1000 - Number(v.timestamp ?? 0))),
    status: v.currentStatus,
  };
}

function busLookup(net: Network, live: Vehicle[], label: string) {
  const v = live.find((x) => x.vehicle?.label?.toUpperCase() === label.toUpperCase());
  if (!v) return { buses: [] };
  const trip = net.trips.get(v.trip?.tripId ?? "");
  return { buses: [{ ...livePoint(v), route: trip?.route, trip_id: trip?.id }] };
}

function routeInfo(net: Network, live: Vehicle[], code: string) {
  const mine = [...net.trips.values()].filter(
    (t) => t.route.toUpperCase() === code.toUpperCase(),
  );
  // Use the longest stop pattern per direction.
  const best = new Map<string, Trip>();
  for (const t of mine) {
    const cur = best.get(t.dir);
    if (!cur || t.calls.length > cur.calls.length) best.set(t.dir, t);
  }
  const ids = new Set(mine.map((t) => t.id));
  return {
    route: mine[0]?.route ?? code,
    directions: [...best.values()].map((t) => ({
      towards: t.towards,
      run_min: t.calls[t.calls.length - 1].min - t.calls[0].min,
      stops: t.calls.map((c) => ({ ...c.stop, min_from_start: c.min - t.calls[0].min })),
    })),
    live: { buses: live.filter((v) => ids.has(v.trip?.tripId ?? "")).map(livePoint) },
  };
}

function stopSearch(net: Network, q: string) {
  const needle = norm(q);
  return {
    places: [...net.byName.entries()]
      .filter(([name]) => name.includes(needle))
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 20)
      .map(([, calls]) => {
        const s = calls[0].trip.calls[calls[0].i].stop;
        return { ...s, kind: "stop", stop_ids: [s.id], trips_a_day: calls.length };
      }),
  };
}

function findStopName(net: Network, idOrName: string): string | null {
  const byId = net.stops.get(idOrName);
  if (byId) return norm(byId.name);
  const n = norm(idOrName);
  if (net.byName.has(n)) return n;
  return [...net.byName.keys()].find((k) => k.includes(n)) ?? null;
}

const stopAt = (net: Network, key: string) => {
  const c = net.byName.get(key)![0];
  return c.trip.calls[c.i].stop;
};

function departures(net: Network, live: Vehicle[], idOrName: string) {
  const key = findStopName(net, idOrName);
  if (!key) return { live: { buses: [] } };
  const s = stopAt(net, key);
  const buses = live.flatMap((v) => {
    const trip = net.trips.get(v.trip?.tripId ?? "");
    if (!trip) return [];
    const here = trip.calls.find((c) => c.seq >= (v.currentStopSequence ?? 0));
    const there = trip.calls.find((c) => here && c.seq >= here.seq && norm(c.stop.name) === key);
    if (!here || !there) return [];
    return [{ bus: v.vehicle?.label, route: trip.route, towards: trip.towards, in_min: there.min - here.min }];
  });
  buses.sort((a, b) => a.in_min - b.in_min);
  return { stop: { ...s, stop_ids: [s.id] }, live: { buses } };
}

interface Ride { trip: Trip; from: number; to: number }

function plan(net: Network, from: string, to: string, time: string | null) {
  const a = findStopName(net, from);
  const b = findStopName(net, to);
  if (!a || !b) return { error: "Stop not found in the Gurugram timetable." };
  const ist = new Date(Date.now() + IST_MS);
  const start = time ? toMin(time) : ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const day = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][
    ist.getUTCDay()
  ];
  const runs = (t: Trip) => net.calendar.get(t.service)?.[day] === "1";

  // First index after `i` at which the trip calls at stop `key`.
  const reach = (t: Trip, i: number, key: string) =>
    t.calls.findIndex((c, j) => j > i && norm(c.stop.name) === key);

  const found = new Map<string, Ride[]>();
  const arrival = (r: Ride[]) => r[r.length - 1].trip.calls[r[r.length - 1].to].min;
  const offer = (rides: Ride[]) => {
    const k = rides.map((r) => r.trip.route).join(">");
    const cur = found.get(k);
    if (!cur || arrival(rides) < arrival(cur)) found.set(k, rides);
  };

  for (const { trip, i } of net.byName.get(a)!) {
    const dep = trip.calls[i].min;
    if (!runs(trip) || dep < start || dep > start + 120) continue;
    const direct = reach(trip, i, b);
    if (direct >= 0) {
      offer([{ trip, from: i, to: direct }]);
      continue;
    }
    for (let x = i + 1; x < trip.calls.length; x++) {
      const at = trip.calls[x];
      for (const next of net.byName.get(norm(at.stop.name))!) {
        const wait = next.trip.calls[next.i].min - at.min;
        if (wait < 3 || wait > 45 || next.trip.route === trip.route || !runs(next.trip)) continue;
        const end = reach(next.trip, next.i, b);
        if (end >= 0) offer([{ trip, from: i, to: x }, { trip: next.trip, from: next.i, to: end }]);
      }
    }
  }

  const options = [...found.values()]
    .map((rides) => {
      const leave = rides[0].trip.calls[rides[0].from].min;
      const ride = rides.reduce((n, r) => n + r.trip.calls[r.to].min - r.trip.calls[r.from].min, 0);
      return {
        leave: hhmm(leave),
        arrive: hhmm(arrival(rides)),
        total_min: arrival(rides) - start,
        ride_min: ride,
        walk_min: 0,
        wait_min: arrival(rides) - start - ride,
        changes: rides.length - 1,
        legs: rides.map((r) => {
          const on = r.trip.calls[r.from];
          const off = r.trip.calls[r.to];
          return {
            bus: r.trip.route,
            towards: r.trip.towards,
            board: on.stop.name,
            board_stop_id: on.stop.id,
            alight: off.stop.name,
            alight_stop_id: off.stop.id,
            board_at: hhmm(on.min),
            arrive_at: hhmm(off.min),
            stops: r.to - r.from,
          };
        }),
      };
    })
    .sort((x, y) => x.total_min - y.total_min || x.changes - y.changes)
    .slice(0, 5);

  return { from: stopAt(net, a), to: stopAt(net, b), time: { leave_after: hhmm(start) }, options };
}

/** Answer a Reclaim City transit API URL for Gurugram from static GTFS + live positions. */
export async function gurugramTransit(url: URL): Promise<unknown> {
  const net = await loadGurugram();
  const q = (k: string) => url.searchParams.get(k) ?? "";
  const endpoint = url.pathname.split("/").pop();
  if (endpoint === "stops") return stopSearch(net, q("q"));
  if (endpoint === "plan") return plan(net, q("from"), q("to"), q("time") || null);
  const live = await vehicles();
  if (endpoint === "buses") return busLookup(net, live, q("bus"));
  if (endpoint === "route") return routeInfo(net, live, q("route"));
  if (endpoint === "departures") return departures(net, live, q("stop"));
  return null;
}
