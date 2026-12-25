import { useQueryClient } from "@tanstack/react-query";
import {
  getListCheckinsQueryKey,
  getListCrowdsourceCitiesQueryKey,
  getGetTransitSummaryQueryKey,
} from "@workspace/api-client-react";
import type {
  CheckinStatus,
  CrowdLevel,
  CheckinDirection,
  LiveBusStatus,
} from "@workspace/api-client-react";

export const LIVE_REFRESH_MS = 10_000;
export const REFRESH_MS = 20_000;

export const LIVE_STATUS_LABEL: Record<LiveBusStatus, string> = {
  moving: "Moving",
  stopped: "Stopped",
};
export const LIVE_STATUSES = Object.keys(LIVE_STATUS_LABEL) as LiveBusStatus[];

export const STATUS_LABEL: Record<CheckinStatus, string> = {
  moving: "Moving",
  delayed: "Delayed",
  crowded: "Crowded",
  stopped: "Stopped",
};
export const STATUSES = Object.keys(STATUS_LABEL) as CheckinStatus[];

export const CROWD_LABEL: Record<CrowdLevel, string> = {
  low: "Seats free",
  moderate: "Standing",
  high: "Packed",
  full: "Full",
};
export const CROWDS = Object.keys(CROWD_LABEL) as CrowdLevel[];

export const DIRECTION_LABEL: Record<CheckinDirection, string> = {
  inbound: "Inbound",
  outbound: "Outbound",
  toward_center: "City center",
  toward_station: "Railway station",
  toward_airport: "Airport",
  toward_bus_stand: "Main public bus stand",
};
export const DIRECTIONS = Object.keys(DIRECTION_LABEL) as CheckinDirection[];

export function compassFromBearing(bearing: number | null | undefined): string {
  if (bearing == null || !Number.isFinite(bearing)) return "Unknown";
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const idx = Math.round((((bearing % 360) + 360) % 360) / 45) % 8;
  return `${Math.round(bearing)}° ${dirs[idx]}`;
}

export function formatSecondsAgo(sec: number | null | undefined): string {
  if (sec == null) return "—";
  if (sec < 5) return "just now";
  if (sec < 60) return `${Math.round(sec)}s ago`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return rem > 0 ? `${mins}m ${rem}s ago` : `${mins}m ago`;
}

export function ago(min: number | null | undefined) {
  if (min == null) return "—";
  if (min < 1) return "just now";
  if (min < 60) return `${Math.round(min)} min ago`;
  return `${Math.floor(min / 60)}h ${Math.round(min % 60)}m ago`;
}

export function errStatus(e: unknown): number | undefined {
  return typeof e === "object" && e && "status" in e
    ? Number((e as { status: unknown }).status)
    : undefined;
}

export function errMessage(e: unknown, fallback: string) {
  if (errStatus(e) === 429) {
    const d =
      typeof e === "object" && e && "data" in e
        ? (e as { data: unknown }).data
        : null;
    if (d && typeof d === "object" && "error" in d) return String((d as { error: unknown }).error);
    return "Rate limit reached. Please try again shortly.";
  }
  const d =
    typeof e === "object" && e && "data" in e
      ? (e as { data: unknown }).data
      : null;
  if (d && typeof d === "object" && "error" in d) {
    return String((d as { error: unknown }).error);
  }
  return fallback;
}

export function useInvalidateTransit() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: getListCheckinsQueryKey() });
    qc.invalidateQueries({ queryKey: getListCrowdsourceCitiesQueryKey() });
    qc.invalidateQueries({ queryKey: getGetTransitSummaryQueryKey() });
  };
}
