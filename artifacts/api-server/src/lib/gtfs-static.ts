/**
 * Static GTFS support using Reclaim City's published zips: public route names
 * and stop lists for routes the feeds and transit API do not fully describe.
 */
import { inflateRawSync } from "node:zlib";

const TTL_MS = 6 * 60 * 60_000;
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

export async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GTFS download HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export function unzipEntry(zip: Buffer, name: string): string {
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

export function parseCsv(text: string): Array<Record<string, string>> {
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

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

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
