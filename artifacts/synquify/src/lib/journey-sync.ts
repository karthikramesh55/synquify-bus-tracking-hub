/**
 * Re-derives stop progress from where the bus icon is drawn, so a stop is only
 * ticked off once the icon has passed it.
 */
interface Point { lat: number; lng: number }

interface Stop extends Point {
  minFromStart: number;
  status: "passed" | "current" | "next" | "upcoming";
  etaMin?: number | null;
}

interface Journey {
  available: boolean;
  stops: Stop[];
  routePath?: Point[];
  currentStopIndex: number;
  runMin?: number | null;
}

const AT_STOP_METRES = 30;

/** Distance along the path of the point closest to `p`, searched between `from` and `to` metres. */
function along(path: Point[], lengths: number[], p: Point, from: number, to: number) {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180);
  let best = { at: from, off: Number.POSITIVE_INFINITY };
  for (let i = 0; i < path.length - 1; i++) {
    if (lengths[i + 1] < from || lengths[i] > to) continue;
    const ax = (path[i].lng - p.lng) * kx;
    const ay = (path[i].lat - p.lat) * 111_320;
    const dx = (path[i + 1].lng - path[i].lng) * kx;
    const dy = (path[i + 1].lat - path[i].lat) * 111_320;
    const sq = dx * dx + dy * dy;
    const f = sq ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / sq)) : 0;
    const off = Math.hypot(ax + dx * f, ay + dy * f);
    if (off < best.off) best = { at: lengths[i] + Math.sqrt(sq) * f, off };
  }
  return best;
}

export function syncJourney<J extends Journey>(journey: J, bus: Point): J {
  const { stops } = journey;
  if (!journey.available || stops.length < 2) return journey;
  const path = journey.routePath && journey.routePath.length >= 2 ? journey.routePath : stops;

  const lengths = [0];
  for (let i = 1; i < path.length; i++) {
    const kx = 111_320 * Math.cos((path[i].lat * Math.PI) / 180);
    lengths.push(
      lengths[i - 1] +
        Math.hypot((path[i].lng - path[i - 1].lng) * kx, (path[i].lat - path[i - 1].lat) * 111_320),
    );
  }
  const total = lengths[lengths.length - 1];

  // Stops are placed in order, so loops and return legs are not confused.
  const stopAt: number[] = [];
  for (const stop of stops) {
    const from = stopAt[stopAt.length - 1] ?? 0;
    // Take the first close pass, then widen if the stop sits far from the path.
    let hit = along(path, lengths, stop, from, from + 3000);
    if (hit.off > 100) hit = along(path, lengths, stop, from, total);
    stopAt.push(hit.at);
  }

  // Look near the server's estimate, which already chose the direction of travel.
  const i = journey.currentStopIndex;
  const at = along(
    path,
    lengths,
    bus,
    stopAt[Math.max(0, i - 2)],
    stopAt[Math.min(stops.length - 1, i + 3)],
  ).at;

  let last = 0;
  while (last + 1 < stops.length && stopAt[last + 1] <= at + AT_STOP_METRES) last++;
  const atStop = Math.abs(at - stopAt[last]) <= AT_STOP_METRES;

  const span = (stopAt[last + 1] ?? stopAt[last]) - stopAt[last];
  const frac = span > 0 ? Math.max(0, Math.min(1, (at - stopAt[last]) / span)) : 0;
  const startMin = stops[last].minFromStart;
  const currentMin = startMin + ((stops[last + 1]?.minFromStart ?? startMin) - startMin) * frac;

  const synced = stops.map((stop, idx) => {
    const status: Stop["status"] =
      idx < last || (idx === last && !atStop)
        ? "passed"
        : idx === last
          ? "current"
          : idx === last + 1
            ? "next"
            : "upcoming";
    const etaMin =
      status === "passed"
        ? null
        : status === "current"
          ? 0
          : Math.max(1, Math.round(stop.minFromStart - currentMin));
    return { ...stop, status, etaMin };
  });

  return {
    ...journey,
    stops: synced,
    currentStopIndex: last,
    coveredStops: last + 1,
    remainingStops: stops.length - last - 1,
    progressPercent: Math.round((Math.min(1, (last + frac) / (stops.length - 1))) * 100),
    etaToDestinationMin:
      journey.runMin != null ? Math.max(0, Math.round(journey.runMin - currentMin)) : null,
  };
}
