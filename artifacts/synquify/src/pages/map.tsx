import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { syncJourney } from "@/lib/journey-sync";
import { useSearch, useLocation } from "wouter";
import {
  useListLiveCities,
  getListLiveCitiesQueryKey,
  useListLiveBuses,
  getListLiveBusesQueryKey,
  useListLiveRoutes,
  getListLiveRoutesQueryKey,
  useGetLiveBusJourney,
  getGetLiveBusJourneyQueryKey,
  useSearchLiveStops,
  getSearchLiveStopsQueryKey,
  useGetLiveStopBuses,
  getGetLiveStopBusesQueryKey,
} from "@workspace/api-client-react";
import type {
  LiveBus,
  LiveBusStatus,
  RoutePoint,
  BusJourneyStop,
  LiveStopMatch,
  StopLiveBus,
  TripPlanLeg,
  TripPlanResponse,
} from "@workspace/api-client-react";
import { BusJourneyProgress } from "@/components/bus-journey-progress";
import {
  TripPlannerPanel,
  type TripPlannerDraft,
} from "@/components/trip-planner-panel";
import {
  MobileBottomSheet,
  type MobileSheetSnap,
} from "@/components/mobile-bottom-sheet";
import { ServiceHoursBanner } from "@/components/service-hours-banner";
import { FeedOutageBanner } from "@/components/feed-outage-banner";
import { useCityServiceStatus } from "@/lib/service-hours";
import {
  ArrowLeft,
  X,
  RefreshCw,
  Pause,
  Play,
  Navigation,
  Radio,
  Accessibility,
  Gauge,
  Search,
  Bus,
  MapPin,
  Clock,
  Users,
  ChevronDown,
  SlidersHorizontal,
  Share2,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  LIVE_REFRESH_MS,
  LIVE_STATUSES,
  LIVE_STATUS_LABEL,
  compassFromBearing,
  formatSecondsAgo,
} from "@/lib/transit";
import { createToyBusIcon } from "@/lib/toy-bus-icon";

interface LiveBusMotion {
  currentLat: number;
  currentLng: number;
  targetLat: number;
  targetLng: number;
  facingLeft: boolean;
}

interface HoverAnchor {
  bus: LiveBus;
  x: number;
  y: number;
}

/**
 * Evaluates a bus's exact road-snapped position along its real GTFS `track`
 * waypoints at the current wall-clock time.
 */
function sampleRouteTrack(
  track: RoutePoint[] | undefined | null,
  elapsedSec: number,
  stepSec: number,
  fallbackBearing: number | null,
  fallbackLat: number,
  fallbackLng: number,
  prevFacingLeft?: boolean,
): { lat: number; lng: number; facingLeft: boolean } {
  const defaultFacing =
    prevFacingLeft != null
      ? prevFacingLeft
      : fallbackBearing != null
        ? ((fallbackBearing % 360) + 360) % 360 > 180
        : false;
  const safeTrack = Array.isArray(track) ? track : [];
  if (safeTrack.length === 0) {
    return { lat: fallbackLat, lng: fallbackLng, facingLeft: defaultFacing };
  }
  if (safeTrack.length === 1) {
    return { lat: safeTrack[0].lat, lng: safeTrack[0].lng, facingLeft: defaultFacing };
  }

  const maxElapsed = (safeTrack.length - 1) * stepSec;
  const clamped = Math.max(0, Math.min(maxElapsed, elapsedSec));
  const segIndex = Math.min(safeTrack.length - 2, Math.floor(clamped / stepSec));
  const frac = Math.max(0, Math.min(1, (clamped - segIndex * stepSec) / stepSec));

  const a = safeTrack[segIndex];
  const b = safeTrack[segIndex + 1];
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;

  // Require >= ~13m of horizontal movement before flipping direction to prevent GPS micro-jitter flips
  const facingLeft =
    Math.abs(dLng) > 0.00012
      ? dLng < 0
      : defaultFacing;

  return {
    lat: a.lat + dLat * frac,
    lng: a.lng + dLng * frac,
    facingLeft,
  };
}

/** The last region picked, kept only in this browser. Storage can be blocked. */
const CITY_KEY = "synquify:city";
function savedCity(): string | null {
  try {
    return localStorage.getItem(CITY_KEY);
  } catch {
    return null;
  }
}
function saveCity(cityId: string): void {
  try {
    localStorage.setItem(CITY_KEY, cityId);
  } catch {
    // Not remembering the region is fine.
  }
}

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Centers the Leaflet map on [lat, lng], offsetting downward on smartphones
 * when a bottom sheet is open so the bus/stop lands in the visible upper map
 * area instead of hiding behind the sheet.
 */
function focusPointForViewport(
  m: L.Map,
  lat: number,
  lng: number,
  zoom: number,
  options: { animate?: boolean; duration?: number; sheetOpen?: boolean } = {},
) {
  const { animate = true, duration = 0.7, sheetOpen = false } = options;
  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  let target: [number, number] = [lat, lng];

  if (isMobile && sheetOpen) {
    // Shift map center down by ~18% of viewport height so the target sits cleanly above the 42dvh sheet
    const shiftY = Math.round(window.innerHeight * 0.18);
    const projected = m.project([lat, lng], zoom);
    const shifted = m.unproject(L.point(projected.x, projected.y + shiftY), zoom);
    target = [shifted.lat, shifted.lng];
  }

  if (animate) {
    m.flyTo(target, zoom, { duration });
  } else {
    m.setView(target, zoom, { animate: false });
  }
}

export default function MapPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  const rawCityParam = (searchParams.get("city") ?? savedCity() ?? "chennai").toLowerCase().trim();
  const routeFilter = searchParams.get("route")?.trim() || undefined;
  const busParam = searchParams.get("bus")?.trim() || undefined;
  const busParamLat = searchParams.get("lat") != null ? Number(searchParams.get("lat")) : NaN;
  const busParamLng = searchParams.get("lng") != null ? Number(searchParams.get("lng")) : NaN;
  const plannerOpen = searchParams.get("plan") === "1";

  const citiesQuery = useListLiveCities({
    query: { queryKey: getListLiveCitiesQueryKey() },
    // Skip any older cached copy of the city list.
    request: { cache: "no-cache" },
  });

  const cityId = useMemo(() => {
    const cities = citiesQuery.data;
    if (!cities || cities.length === 0) return rawCityParam || "chennai";
    return cities.some((c) => c.id === rawCityParam) ? rawCityParam : cities[0].id;
  }, [rawCityParam, citiesQuery.data]);

  const [status, setStatus] = useState<LiveBusStatus | undefined>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedBusSnapshot, setSelectedBusSnapshot] = useState<LiveBus | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<HoverAnchor | null>(null);
  const [motionLive, setMotionLive] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mobileSheetSnap, setMobileSheetSnap] = useState<MobileSheetSnap>("half");

  // City-wide bus, route & stop search state
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchText, setSearchText] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchPromptActive, setSearchPromptActive] = useState(false);
  const [selectedStop, setSelectedStop] = useState<LiveStopMatch | null>(null);
  const [activePlan, setActivePlan] = useState<TripPlanResponse | null>(null);
  const [selectedOptionIndex, setSelectedOptionIndex] = useState(0);
  const [returnToPlanOptionIndex, setReturnToPlanOptionIndex] = useState<number | null>(null);
  const [tripDraft, setTripDraft] = useState<TripPlannerDraft>({
    fromInput: "",
    toInput: "",
    departureTime: "",
    optimizeBy: "fastest",
    submitted: null,
  });

  const activePlanOption = useMemo(() => {
    if (!plannerOpen || !activePlan || activePlan.options.length === 0) return null;
    return activePlan.options[selectedOptionIndex] ?? activePlan.options[0] ?? null;
  }, [plannerOpen, activePlan, selectedOptionIndex]);

  const plannedPrimaryRoutes = useMemo(() => {
    if (!activePlanOption) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const leg of activePlanOption.legs) {
      if (leg.kind === "bus" && leg.route) {
        const key = leg.route.toUpperCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push(leg.route);
        }
      }
    }
    return list;
  }, [activePlanOption]);

  const plannedRoutes = useMemo(() => {
    if (!activePlanOption) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const leg of activePlanOption.legs) {
      if (leg.kind === "bus" && leg.route) {
        const key = leg.route.toUpperCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push(leg.route);
        }
        for (const alt of leg.otherRoutes ?? []) {
          const altKey = alt.trim().toUpperCase();
          if (altKey && !seen.has(altKey) && list.length < 10) {
            seen.add(altKey);
            list.push(alt.trim());
          }
        }
      }
    }
    return list;
  }, [activePlanOption]);

  // Clear conflicting panels whenever the header "Plan trip" button opens or closes the planner
  useEffect(() => {
    if (plannerOpen) {
      setSelectedId(null);
      setSelectedBusSnapshot(null);
      setSelectedStop(null);
      setSearchOpen(false);
      setFiltersOpen(false);
      setMobileSheetSnap("half");
    } else {
      setActivePlan(null);
      setSelectedOptionIndex(0);
    }
  }, [plannerOpen]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchText.trim()), 180);
    return () => clearTimeout(t);
  }, [searchText]);

  const [bounds, setBounds] = useState<{
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  } | null>(null);

  // Clear active trip plan if planner is closed via header toggle
  useEffect(() => {
    if (!plannerOpen && activePlan) {
      setActivePlan(null);
      setSelectedOptionIndex(0);
    }
  }, [plannerOpen, activePlan]);

  // Close search dropdown / filters popover on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setFiltersOpen(false);
        setSearchPromptActive(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Live routes & buses serving the selected stop
  const stopBusesQuery = useGetLiveStopBuses(
    { city: cityId, stop: selectedStop?.id ?? "" },
    {
      query: {
        queryKey: getGetLiveStopBusesQueryKey({
          city: cityId,
          stop: selectedStop?.id ?? "",
        }),
        enabled: Boolean(selectedStop),
        refetchInterval: LIVE_REFRESH_MS,
      },
    },
  );

  const stopServingRoutes = useMemo(() => {
    if (!selectedStop || !stopBusesQuery.data) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const r of stopBusesQuery.data.routes ?? []) {
      const key = r.route.trim().toUpperCase();
      if (key && !seen.has(key) && list.length < 10) {
        seen.add(key);
        list.push(r.route.trim());
      }
    }
    for (const b of stopBusesQuery.data.buses ?? []) {
      const key = b.route.trim().toUpperCase();
      if (key && !seen.has(key) && list.length < 10) {
        seen.add(key);
        list.push(b.route.trim());
      }
    }
    return list;
  }, [selectedStop, stopBusesQuery.data]);

  const hasActiveSelection = Boolean(
    routeFilter || selectedStop || activePlanOption || selectedBusSnapshot,
  );

  const effectiveRouteFilter =
    plannedRoutes.length > 0
      ? plannedRoutes.join(",")
      : routeFilter
        ? routeFilter
        : stopServingRoutes.length > 0
          ? stopServingRoutes.join(",")
          : undefined;

  const busParams = useMemo(
    () => ({
      city: cityId,
      ...(effectiveRouteFilter ? { route: effectiveRouteFilter } : {}),
      ...(status ? { status } : {}),
      ...(bounds && !effectiveRouteFilter ? bounds : {}),
    }),
    [cityId, effectiveRouteFilter, status, bounds],
  );

  const cityReady = Boolean(citiesQuery.data && citiesQuery.data.length > 0);

  const busesQuery = useListLiveBuses(busParams, {
    query: {
      queryKey: getListLiveBusesQueryKey(busParams),
      enabled: cityReady && Boolean(effectiveRouteFilter),
      refetchInterval: LIVE_REFRESH_MS,
      placeholderData: (prev) => (effectiveRouteFilter ? prev : undefined),
    },
  });

  // Dedicated city-wide search query (searches ALL buses in city, ignoring viewport bounds)
  const searchBusParams = useMemo(
    () => ({
      city: cityId,
      q: debouncedQuery,
    }),
    [cityId, debouncedQuery],
  );

  const searchQuery = useListLiveBuses(searchBusParams, {
    query: {
      queryKey: getListLiveBusesQueryKey(searchBusParams),
      enabled: debouncedQuery.length >= 1,
    },
  });

  // City-wide transit stop search query
  const stopSearchQuery = useSearchLiveStops(
    { city: cityId, q: debouncedQuery },
    {
      query: {
        queryKey: getSearchLiveStopsQueryKey({ city: cityId, q: debouncedQuery }),
        enabled: debouncedQuery.length >= 2,
      },
    },
  );

  const routesQuery = useListLiveRoutes(
    { city: cityId },
    {
      query: {
        queryKey: getListLiveRoutesQueryKey({ city: cityId }),
        enabled: cityReady,
        refetchInterval: 30_000,
      },
    },
  );

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const stopsLayer = useRef<L.LayerGroup | null>(null);
  const trackLayer = useRef<L.LayerGroup | null>(null);
  const busLayer = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const markerIconKeyRef = useRef<Map<string, string>>(new Map());
  const motionRef = useRef<Map<string, LiveBusMotion>>(new Map());
  const busesRef = useRef<LiveBus[]>([]);
  const snapshotMetaRef = useRef<{ snapshotEpochSec: number; stepSec: number; clientReceivedMs: number }>({
    snapshotEpochSec: Math.floor(Date.now() / 1000),
    stepSec: 5,
    clientReceivedMs: Date.now(),
  });
  const lastCityRef = useRef<string | null>(null);
  const autoFitRouteKeyRef = useRef<string | null>(null);
  const handledBusParamKeyRef = useRef<string | null>(null);

  // Fallback city-wide vehicle lookup when deep-linking a specific ?bus= (handles hashed route IDs)
  const deepLinkBusParams = useMemo(
    () => ({
      city: cityId,
      q: busParam ?? "",
    }),
    [cityId, busParam],
  );
  const deepLinkBusQuery = useListLiveBuses(deepLinkBusParams, {
    query: {
      queryKey: getListLiveBusesQueryKey(deepLinkBusParams),
      enabled: cityReady && Boolean(busParam),
      refetchInterval: LIVE_REFRESH_MS,
    },
  });

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const hoveredIdRef = useRef(hoveredId);
  hoveredIdRef.current = hoveredId;
  const motionLiveRef = useRef(motionLive);
  motionLiveRef.current = motionLive;

  const liveData = busesQuery.data;
  const rawBuses = useMemo(() => {
    // Do NOT show all live buses by default — only render buses serving an active
    // route filter, selected bus stop, planned trip, or explicitly selected bus
    if (!hasActiveSelection) return [];

    const feedBuses = effectiveRouteFilter ? (liveData?.buses ?? []) : [];

    if (activePlanOption) {
      const byId = new Map<string, LiveBus>();
      for (const leg of activePlanOption.legs) {
        if (leg.kind === "bus" && Array.isArray(leg.liveBuses)) {
          for (const b of leg.liveBuses) {
            byId.set(b.id, b);
          }
        }
      }
      for (const b of feedBuses) {
        const prev = byId.get(b.id);
        if (!prev || Date.parse(b.timestamp) >= Date.parse(prev.timestamp)) {
          byId.set(b.id, b);
        }
      }
      return Array.from(byId.values());
    }

    if (selectedStop) {
      const byId = new Map<string, LiveBus>();
      const byReg = new Map<string, LiveBus>();
      for (const b of feedBuses) {
        byId.set(b.id, b);
        byReg.set(b.vehicleLabel.toUpperCase(), b);
      }
      for (const sb of stopBusesQuery.data?.buses ?? []) {
        if (sb.lat == null || sb.lng == null) continue;
        const existing = byReg.get(sb.vehicleLabel.toUpperCase());
        if (existing) {
          byId.set(existing.id, { ...existing, route: sb.route });
        } else {
          byId.set(sb.id, {
            id: sb.id,
            cityId,
            route: sb.route,
            vehicleLabel: sb.vehicleLabel,
            lat: sb.lat,
            lng: sb.lng,
            bearing: null,
            speedKmh: null,
            status: "moving",
            wheelchairAccessible: sb.lowFloor,
            routeTracked: false,
            track: [{ lat: sb.lat, lng: sb.lng }],
            updatedSecondsAgo: 10,
            timestamp: new Date().toISOString(),
          });
        }
      }
      const list = Array.from(byId.values());
      return status ? list.filter((b) => b.status === status) : list;
    }

    if (busParam && deepLinkBusQuery.data?.buses?.length) {
      const byId = new Map<string, LiveBus>();
      for (const b of feedBuses) byId.set(b.id, b);
      const normTarget = busParam.trim().toUpperCase();
      for (const b of deepLinkBusQuery.data.buses) {
        if (
          b.vehicleLabel.trim().toUpperCase() === normTarget ||
          b.id.trim().toUpperCase() === normTarget
        ) {
          byId.set(b.id, b);
        }
      }
      return Array.from(byId.values());
    }

    return feedBuses;
  }, [
    hasActiveSelection,
    effectiveRouteFilter,
    liveData?.buses,
    activePlanOption,
    selectedStop,
    stopBusesQuery.data?.buses,
    busParam,
    deepLinkBusQuery.data?.buses,
    cityId,
    status,
  ]);

  // Keep the user's selected bus alive in the rendered list & refreshed snapshot until they click Close
  useEffect(() => {
    if (!selectedId) {
      setSelectedBusSnapshot(null);
      return;
    }
    const fresh = rawBuses.find((b) => b.id === selectedId);
    if (fresh) {
      setSelectedBusSnapshot(fresh);
    }
  }, [selectedId, rawBuses]);

  const buses = useMemo(() => {
    if (selectedBusSnapshot && !rawBuses.some((b) => b.id === selectedBusSnapshot.id)) {
      return [...rawBuses, selectedBusSnapshot];
    }
    return rawBuses;
  }, [rawBuses, selectedBusSnapshot]);

  const serviceStatus = useCityServiceStatus(cityId);
  const [dismissedServiceBannerCity, setDismissedServiceBannerCity] = useState<string | null>(null);
  useEffect(() => {
    setDismissedServiceBannerCity(null);
  }, [cityId]);
  busesRef.current = buses;

  // Record exact receipt time of each new server snapshot so elapsed time is drift-free
  useEffect(() => {
    if (!liveData) return;
    snapshotMetaRef.current = {
      snapshotEpochSec: liveData.snapshotEpochSec,
      stepSec: liveData.stepSec || 5,
      clientReceivedMs: Date.now(),
    };
  }, [liveData?.fetchedAt, liveData?.snapshotEpochSec, liveData?.stepSec]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const m = L.map(mapEl.current, {
      center: [13.0604, 80.2496],
      zoom: 13,
      zoomControl: false,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      className: "mono-tiles",
      attribution: "&copy; OpenStreetMap · Route-tracked GPS via Reclaim City",
    }).addTo(m);
    L.control.zoom({ position: "bottomleft" }).addTo(m);
    stopsLayer.current = L.layerGroup().addTo(m);
    trackLayer.current = L.layerGroup().addTo(m);
    busLayer.current = L.layerGroup().addTo(m);

    m.on("click", () => {
      // Keep the selected bus detail pane open until the user clicks Close;
      // on smartphones, minimize an expanded bottom sheet to `peek` so the user can view the live map freely.
      setSearchOpen(false);
      setSearchPromptActive(false);
      setFiltersOpen(false);
      if (typeof window !== "undefined" && window.innerWidth < 768) {
        setMobileSheetSnap((prev) => (prev === "peek" ? prev : "peek"));
      }
    });

    let boundsTimer: ReturnType<typeof setTimeout> | null = null;
    const syncBoundsImmediate = () => {
      const b = m.getBounds();
      setBounds({
        minLat: Number(b.getSouth().toFixed(4)),
        maxLat: Number(b.getNorth().toFixed(4)),
        minLng: Number(b.getWest().toFixed(4)),
        maxLng: Number(b.getEast().toFixed(4)),
      });
    };
    const syncBoundsDebounced = () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = setTimeout(syncBoundsImmediate, 180);
    };

    const syncHoverPos = () => {
      const hid = hoveredIdRef.current;
      if (!hid) return;
      const mk = markersRef.current.get(hid);
      const bus = busesRef.current.find((item) => item.id === hid);
      if (mk && bus) {
        const pt = m.latLngToContainerPoint(mk.getLatLng());
        setHoverAnchor({ bus, x: pt.x, y: pt.y });
      }
    };

    m.on("moveend zoomend", syncBoundsDebounced);
    m.on("move zoom", syncHoverPos);
    syncBoundsImmediate();

    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(mapEl.current);
    return () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Center map cleanly on initial city mount (e.g. navigating from /routes?city=...)
  // and whenever the user switches live city
  useEffect(() => {
    const m = map.current;
    const targetCity = citiesQuery.data?.find((c) => c.id === cityId);
    if (!m || !targetCity) return;

    if (lastCityRef.current === null) {
      lastCityRef.current = cityId;
      m.setView([targetCity.centerLat, targetCity.centerLng], targetCity.defaultZoom, {
        animate: false,
      });
      return;
    }

    if (lastCityRef.current !== cityId) {
      lastCityRef.current = cityId;
      autoFitRouteKeyRef.current = null;
      setStatus(undefined);
      setSelectedId(null);
      setSelectedBusSnapshot(null);
      setSelectedStop(null);
      setActivePlan(null);
      setSelectedOptionIndex(0);
      setReturnToPlanOptionIndex(null);
      setTripDraft({
        fromInput: "",
        toInput: "",
        departureTime: "",
        optimizeBy: "fastest",
        submitted: null,
      });
      setHoveredId(null);
      setHoverAnchor(null);
      setSearchText("");
      setDebouncedQuery("");
      setSearchOpen(false);
      setBounds(null);
      m.setView([targetCity.centerLat, targetCity.centerLng], targetCity.defaultZoom, {
        animate: true,
      });
    }
  }, [cityId, citiesQuery.data]);

  // Auto-select & focus a deep-linked bus (e.g. clicked under "Live buses serving this stop" on /routes)
  useEffect(() => {
    if (!busParam || !cityReady) {
      if (!busParam) handledBusParamKeyRef.current = null;
      return;
    }

    const normTarget = busParam.trim().toUpperCase();
    const candidates = [
      ...(busesQuery.data?.buses ?? []),
      ...(deepLinkBusQuery.data?.buses ?? []),
    ];
    const liveMatch = candidates.find(
      (b) =>
        b.cityId === cityId &&
        (b.vehicleLabel.trim().toUpperCase() === normTarget ||
          b.id.trim().toUpperCase() === normTarget ||
          b.id.trim().toUpperCase() === `${cityId.toUpperCase()}:${normTarget}`),
    );

    const key = `${cityId}:${normTarget}`;

    if (liveMatch) {
      const upgradedFromSynthetic =
        selectedId === `synthetic:${cityId}:${normTarget}` ||
        selectedBusSnapshot?.id === `synthetic:${cityId}:${normTarget}`;
      if (handledBusParamKeyRef.current !== `${key}:live` || upgradedFromSynthetic) {
        handledBusParamKeyRef.current = `${key}:live`;
        setSelectedStop(null);
        setActivePlan(null);
        setSelectedId(liveMatch.id);
        setSelectedBusSnapshot(liveMatch);
        setMobileSheetSnap("half");
        setSearchText(liveMatch.route);
        if (map.current) {
          focusPointForViewport(map.current, liveMatch.lat, liveMatch.lng, 15, {
            animate: true,
            sheetOpen: true,
          });
        }
      }
      return;
    }

    // Immediate fallback snapshot from URL lat/lng while live feed resolves (or if bus just missed a ping)
    if (
      handledBusParamKeyRef.current !== `${key}:synthetic` &&
      handledBusParamKeyRef.current !== `${key}:live` &&
      Number.isFinite(busParamLat) &&
      Number.isFinite(busParamLng) &&
      busParamLat >= 5 &&
      busParamLat <= 38 &&
      busParamLng >= 67 &&
      busParamLng <= 98
    ) {
      handledBusParamKeyRef.current = `${key}:synthetic`;
      const synthetic: LiveBus = {
        id: `synthetic:${cityId}:${normTarget}`,
        cityId,
        route: routeFilter || busParam,
        vehicleLabel: busParam,
        lat: busParamLat,
        lng: busParamLng,
        bearing: null,
        speedKmh: null,
        status: "moving",
        wheelchairAccessible: false,
        routeTracked: false,
        track: [{ lat: busParamLat, lng: busParamLng }],
        updatedSecondsAgo: 0,
        timestamp: new Date().toISOString(),
      };
      setSelectedStop(null);
      setActivePlan(null);
      setSelectedId(synthetic.id);
      setSelectedBusSnapshot(synthetic);
      setMobileSheetSnap("half");
      if (routeFilter) setSearchText(routeFilter);
      if (map.current) {
        focusPointForViewport(map.current, busParamLat, busParamLng, 15, {
          animate: false,
          sheetOpen: true,
        });
      }
    }
  }, [
    busParam,
    busParamLat,
    busParamLng,
    cityId,
    cityReady,
    routeFilter,
    busesQuery.data?.buses,
    deepLinkBusQuery.data?.buses,
    selectedId,
    selectedBusSnapshot?.id,
  ]);

  // When arriving on a route filter (e.g. from /routes), frame its live buses in view once loaded
  useEffect(() => {
    const m = map.current;
    if (!m || !routeFilter || busParam || activePlan || selectedStop) {
      if (!routeFilter) autoFitRouteKeyRef.current = null;
      return;
    }
    const key = `${cityId}:${routeFilter}`;
    if (autoFitRouteKeyRef.current === key) return;
    const matching = buses.filter((b) => b.cityId === cityId);
    if (matching.length === 0) return;

    autoFitRouteKeyRef.current = key;
    if (matching.length === 1) {
      m.setView([matching[0].lat, matching[0].lng], 14, { animate: true });
    } else {
      const latLngs = matching.map((b) => [b.lat, b.lng] as [number, number]);
      m.fitBounds(L.latLngBounds(latLngs), { padding: [64, 64], maxZoom: 14 });
    }
  }, [cityId, routeFilter, buses, activePlan, selectedStop]);

  // Draw the hovered or selected bus's real upcoming road-following route trajectory
  useEffect(() => {
    const tl = trackLayer.current;
    if (!tl) return;
    tl.clearLayers();

    const activeId = hoveredId ?? selectedId;
    if (!activeId) return;
    const bus = buses.find((b) => b.id === activeId);
    if (!bus || !Array.isArray(bus.track) || bus.track.length < 2) return;

    const coords = bus.track.map((pt) => [pt.lat, pt.lng] as [number, number]);
    const isSelTrack = bus.id === selectedId;
    L.polyline(coords, {
      color: isSelTrack ? "#16a34a" : "#111111",
      weight: isSelTrack ? 4.5 : 3.5,
      opacity: 0.9,
      dashArray: "6 5",
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
    }).addTo(tl);

    const end = coords[coords.length - 1];
    L.circleMarker(end, {
      radius: 4.5,
      color: isSelTrack ? "#16a34a" : "#111111",
      weight: 2,
      fillColor: "#f7f7f5",
      fillOpacity: 1,
      interactive: false,
    }).addTo(tl);
  }, [hoveredId, selectedId, buses]);

  // Sync live GPS toy bus markers
  useEffect(() => {
    const g = busLayer.current;
    const m = map.current;
    if (!g || !m) return;

    const nextIds = new Set(buses.map((b) => b.id));
    for (const [id, mk] of markersRef.current.entries()) {
      if (!nextIds.has(id)) {
        g.removeLayer(mk);
        markersRef.current.delete(id);
        markerIconKeyRef.current.delete(id);
        motionRef.current.delete(id);
      }
    }

    const elapsedSec = Math.max(
      0,
      Date.now() / 1000 - snapshotMetaRef.current.snapshotEpochSec,
    );

    buses.forEach((bus) => {
      const prevState = motionRef.current.get(bus.id);
      const initialSample = sampleRouteTrack(
        bus.track,
        elapsedSec,
        snapshotMetaRef.current.stepSec,
        bus.bearing,
        bus.lat,
        bus.lng,
        prevState?.facingLeft,
      );

      let state = prevState;
      if (!state) {
        state = {
          currentLat: initialSample.lat,
          currentLng: initialSample.lng,
          targetLat: initialSample.lat,
          targetLng: initialSample.lng,
          facingLeft: initialSample.facingLeft,
        };
        motionRef.current.set(bus.id, state);
      } else {
        state.targetLat = initialSample.lat;
        state.targetLng = initialSample.lng;
        state.facingLeft = initialSample.facingLeft;
      }

      const isSelected = bus.id === selectedId;
      const isHovered = bus.id === hoveredId;
      const rolling = motionLive && bus.status === "moving" && !isHovered;
      const freshness = Math.max(0.45, Math.min(1, 1 - bus.updatedSecondsAgo / 600));
      const iconKey = `${bus.route}|${bus.status}|${isSelected ? 1 : 0}|${isHovered ? 1 : 0}|${state.facingLeft ? 1 : 0}|${rolling ? 1 : 0}`;

      const existing = markersRef.current.get(bus.id);
      if (existing) {
        // Only rebuild marker DOM when visual state actually changes (eliminates 95%+ DOM churn)
        if (markerIconKeyRef.current.get(bus.id) !== iconKey) {
          const icon = createToyBusIcon({
            route: bus.route,
            status: bus.status,
            selected: isSelected,
            hovered: isHovered,
            facingLeft: state.facingLeft,
            rolling,
          });
          existing.setIcon(icon);
          markerIconKeyRef.current.set(bus.id, iconKey);
        }
        existing.setZIndexOffset(isSelected ? 1200 : isHovered ? 1100 : 100);
        existing.setOpacity(freshness);
      } else {
        const icon = createToyBusIcon({
          route: bus.route,
          status: bus.status,
          selected: isSelected,
          hovered: isHovered,
          facingLeft: state.facingLeft,
          rolling,
        });
        const mk = L.marker([state.currentLat, state.currentLng], {
          icon,
          zIndexOffset: isSelected ? 1200 : isHovered ? 1100 : 100,
        });
        mk.setOpacity(freshness);

        mk.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          const latest = busesRef.current.find((item) => item.id === bus.id) ?? bus;
          setSelectedId(bus.id);
          setSelectedBusSnapshot(latest);
          setMobileSheetSnap("half");
          setSearchOpen(false);
          if (map.current && typeof window !== "undefined" && window.innerWidth < 768) {
            const z = Math.max(map.current.getZoom(), 14);
            focusPointForViewport(map.current, latest.lat, latest.lng, z, {
              animate: true,
              duration: 0.45,
              sheetOpen: true,
            });
          }
        });

        mk.on("mouseover", () => {
          setHoveredId(bus.id);
          const pt = m.latLngToContainerPoint(mk.getLatLng());
          const latest = busesRef.current.find((item) => item.id === bus.id) ?? bus;
          setHoverAnchor({ bus: latest, x: pt.x, y: pt.y });
        });

        mk.on("mouseout", () => {
          setHoveredId((prev) => (prev === bus.id ? null : prev));
          setHoverAnchor((prev) => (prev?.bus.id === bus.id ? null : prev));
        });

        mk.addTo(g);
        markersRef.current.set(bus.id, mk);
        markerIconKeyRef.current.set(bus.id, iconKey);
      }
    });
  }, [buses, selectedId, hoveredId, motionLive]);

  // Accurate 60fps road-following animation loop:
  // Every route-tracked bus moves strictly along its real GTFS `track` waypoints
  // computed from the street geometry — zero off-road wandering.
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;

      if (motionLiveRef.current && !document.hidden) {
        // Use true server UTC snapshotEpochSec so cached responses never snap buses backward
        const elapsedSec = Math.max(
          0,
          Date.now() / 1000 - snapshotMetaRef.current.snapshotEpochSec,
        );
        const stepSec = snapshotMetaRef.current.stepSec;

        for (const bus of busesRef.current) {
          // Pause hovered bus right under the cursor for effortless reading & clicking
          if (bus.id === hoveredIdRef.current) continue;

          const st = motionRef.current.get(bus.id);
          const mk = markersRef.current.get(bus.id);
          if (!st || !mk) continue;

          if (bus.routeTracked && Array.isArray(bus.track) && bus.track.length >= 2) {
            const target = sampleRouteTrack(
              bus.track,
              elapsedSec,
              stepSec,
              bus.bearing,
              bus.lat,
              bus.lng,
              st.facingLeft,
            );
            const dLat = target.lat - st.currentLat;
            const dLng = target.lng - st.currentLng;
            const gap = Math.hypot(dLat, dLng);

            if (gap > 0.025) {
              // Snap cleanly only if vehicle jumped across the city (>2.5km)
              st.currentLat = target.lat;
              st.currentLng = target.lng;
              mk.setLatLng([st.currentLat, st.currentLng]);
            } else if (gap > 0.000005) {
              // Smooth, steady glide along the exact road-snapped route coordinate
              const alpha = Math.min(1, dt * 1.8);
              st.currentLat += dLat * alpha;
              st.currentLng += dLng * alpha;
              mk.setLatLng([st.currentLat, st.currentLng]);
            }

            if (target.facingLeft !== st.facingLeft) {
              st.facingLeft = target.facingLeft;
              const isSelected = bus.id === selectedIdRef.current;
              mk.setIcon(
                createToyBusIcon({
                  route: bus.route,
                  status: bus.status,
                  selected: isSelected,
                  hovered: false,
                  facingLeft: target.facingLeft,
                  rolling: bus.status === "moving",
                }),
              );
              markerIconKeyRef.current.set(
                bus.id,
                `${bus.route}|${bus.status}|${isSelected ? 1 : 0}|0|${target.facingLeft ? 1 : 0}|${bus.status === "moving" ? 1 : 0}`,
              );
            }
          } else {
            // Non-route-tracked / stationary bus: smoothly ease ONLY to real GPS coordinate
            const dLat = st.targetLat - st.currentLat;
            const dLng = st.targetLng - st.currentLng;
            if (Math.hypot(dLat, dLng) > 0.00001) {
              const alpha = Math.min(1, dt * 1.5);
              st.currentLat += dLat * alpha;
              st.currentLng += dLng * alpha;
              mk.setLatLng([st.currentLat, st.currentLng]);
            }
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const selected =
    buses.find((b) => b.id === selectedId) ?? selectedBusSnapshot ?? null;
  const activeCity =
    liveData?.city ?? citiesQuery.data?.find((c) => c.id === cityId);

  // Fetch real-time ordered stops & journey progress for the currently selected bus
  const journeyParams = useMemo(
    () =>
      selected
        ? {
            city: cityId,
            bus: selected.vehicleLabel,
            route: selected.route,
            lat: selected.lat,
            lng: selected.lng,
            ...(selected.bearing != null ? { bearing: selected.bearing } : {}),
          }
        : { city: cityId, bus: "" },
    [cityId, selected?.vehicleLabel, selected?.route, selected?.lat, selected?.lng, selected?.bearing],
  );

  const journeyQuery = useGetLiveBusJourney(journeyParams, {
    query: {
      queryKey: getGetLiveBusJourneyQueryKey(journeyParams),
      enabled: Boolean(selected),
      refetchInterval: LIVE_REFRESH_MS,
      placeholderData: (prev) =>
        prev && selected && prev.vehicleLabel === selected.vehicleLabel ? prev : undefined,
    },
  });

  // Stop progress follows the drawn icon, so both always tell the same story.
  const [journey, setJourney] = useState(journeyQuery.data);
  useEffect(() => {
    const data = journeyQuery.data;
    const id = selected?.id;
    let signature = "";
    const update = () => {
      const icon = id ? motionRef.current.get(id) : undefined;
      const next =
        data && icon ? syncJourney(data, { lat: icon.currentLat, lng: icon.currentLng }) : data;
      const key = next
        ? `${next.currentStopIndex}|${next.progressPercent}|${next.stops.map((st) => `${st.status}${st.etaMin}`).join()}`
        : "";
      if (key !== signature || !next) {
        signature = key;
        setJourney(next);
      }
    };
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [journeyQuery.data, selected?.id]);

  // Render the selected bus's ordered stops & route progress line directly on the map
  useEffect(() => {
    const sl = stopsLayer.current;
    if (!sl) return;
    sl.clearLayers();

    if (!selected && activePlan?.from && activePlan?.to) {
      const fromPt: [number, number] = [activePlan.from.lat, activePlan.from.lng];
      const toPt: [number, number] = [activePlan.to.lat, activePlan.to.lng];

      if (activePlanOption && activePlanOption.legs.length > 0) {
        activePlanOption.legs.forEach((leg) => {
          const coords: [number, number][] = (leg.path ?? []).map((pt) => [pt.lat, pt.lng]);
          if (leg.kind === "bus" && coords.length >= 2) {
            // White outer casing for crisp street contrast
            L.polyline(coords, {
              color: "#ffffff",
              weight: 8,
              opacity: 0.9,
              lineCap: "round",
              lineJoin: "round",
              interactive: false,
            }).addTo(sl);
            // Solid green road-following bus route polyline
            L.polyline(coords, {
              color: "#16a34a",
              weight: 4.5,
              opacity: 0.95,
              lineCap: "round",
              lineJoin: "round",
              interactive: false,
            }).addTo(sl);

            // Intermediate stops along this bus leg
            (leg.stops ?? []).forEach((st, idx) => {
              const isEndpoint = idx === 0 || idx === leg.stops.length - 1;
              L.circleMarker([st.lat, st.lng], {
                radius: isEndpoint ? 6 : 4,
                color: "#14532d",
                weight: isEndpoint ? 2.5 : 1.75,
                fillColor: isEndpoint ? "#16a34a" : "#ffffff",
                fillOpacity: 1,
              })
                .bindTooltip(
                  `${leg.route ? `Route ${escapeHtmlText(leg.route)} · ` : ""}${escapeHtmlText(st.name)}`,
                  { direction: "top", offset: [0, -6] },
                )
                .addTo(sl);
            });
          } else if (leg.kind === "walk" && coords.length >= 2) {
            L.polyline(coords, {
              color: "#111111",
              weight: 3,
              opacity: 0.7,
              dashArray: "4 7",
              lineCap: "round",
              interactive: false,
            }).addTo(sl);
          }
        });
      }

      L.circleMarker(fromPt, {
        radius: 8,
        color: "#14532d",
        weight: 3,
        fillColor: "#16a34a",
        fillOpacity: 1,
      })
        .bindTooltip(`From: ${escapeHtmlText(activePlan.from.name)}`, {
          permanent: true,
          direction: "top",
          offset: [0, -10],
        })
        .addTo(sl);
      L.circleMarker(toPt, {
        radius: 8,
        color: "#111111",
        weight: 3,
        fillColor: "#111111",
        fillOpacity: 1,
      })
        .bindTooltip(`To: ${escapeHtmlText(activePlan.to.name)}`, {
          permanent: true,
          direction: "top",
          offset: [0, -10],
        })
        .addTo(sl);
      return;
    }
    if (!selected && selectedStop) {
      L.circleMarker([selectedStop.lat, selectedStop.lng], {
        radius: 8,
        color: "#14532d",
        weight: 3,
        fillColor: "#16a34a",
        fillOpacity: 1,
      })
        .bindTooltip(escapeHtmlText(selectedStop.name), {
          permanent: true,
          direction: "top",
          offset: [0, -10],
        })
        .addTo(sl);
      return;
    }
    if (!selected || !journey || !journey.available || journey.stops.length < 2) {
      return;
    }

    // Use real road-following routePath (snapped to OpenStreetMap roads via OSRM) instead of straight stop chords
    const roadPts: [number, number][] =
      Array.isArray(journey.routePath) && journey.routePath.length >= 2
        ? journey.routePath.map((p) => [p.lat, p.lng])
        : journey.stops.map((s) => [s.lat, s.lng]);

    // Split road-following polyline at the point closest to the selected bus's icon
    const busAt = motionRef.current.get(selected.id);
    const busLat = busAt?.currentLat ?? selected.lat;
    const busLng = busAt?.currentLng ?? selected.lng;
    let splitIdx = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < roadPts.length; i++) {
      const d = (roadPts[i][0] - busLat) ** 2 + (roadPts[i][1] - busLng) ** 2;
      if (d < bestD) {
        bestD = d;
        splitIdx = i;
      }
    }

    const passedCoords = roadPts.slice(0, splitIdx + 1);
    const upcomingCoords = roadPts.slice(splitIdx);

    if (passedCoords.length >= 2) {
      L.polyline(passedCoords, {
        color: "#ffffff",
        weight: 8,
        opacity: 0.9,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(sl);
      L.polyline(passedCoords, {
        color: "#16a34a",
        weight: 4.5,
        opacity: 0.95,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(sl);
    }
    if (upcomingCoords.length >= 2) {
      L.polyline(upcomingCoords, {
        color: "#ffffff",
        weight: 7,
        opacity: 0.85,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(sl);
      L.polyline(upcomingCoords, {
        color: "#16a34a",
        weight: 3.5,
        opacity: 0.75,
        dashArray: "6 6",
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(sl);
    }

    journey.stops.forEach((s) => {
      const isCovered = s.status === "passed" || s.status === "current";
      const isNext = s.status === "next";
      const isCurrent = s.status === "current";
      L.circleMarker([s.lat, s.lng], {
        radius: isNext || isCurrent ? 6.5 : 4.5,
        color: "#14532d",
        weight: isNext || isCurrent ? 2.5 : 1.75,
        fillColor: isCovered ? "#16a34a" : "#ffffff",
        fillOpacity: 1,
      })
        .bindTooltip(
          `${s.sequence}. ${escapeHtmlText(s.name)}${s.status === "passed" ? " (Covered)" : s.status === "current" ? " (Public bus here)" : s.etaMin != null ? ` (~${s.etaMin}min)` : ""}`,
          { direction: "top", offset: [0, -6] },
        )
        .addTo(sl);
    });
  }, [selected?.id, selectedStop, activePlan, activePlanOption, journey]);

  const handleFocusStop = (stop: BusJourneyStop) => {
    if (map.current) {
      map.current.flyTo([stop.lat, stop.lng], Math.max(map.current.getZoom(), 15), {
        duration: 0.5,
      });
    }
  };

  const { toast } = useToast();
  const shareBus = async (bus: LiveBus) => {
    const qp = new URLSearchParams({
      city: cityId,
      bus: bus.vehicleLabel,
      lat: String(bus.lat),
      lng: String(bus.lng),
    });
    const url = `${window.location.origin}${import.meta.env.BASE_URL}?${qp}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `Public bus ${bus.route} on Synquify`, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast({ title: "Link copied" });
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast({ title: "Couldn't share this public bus", description: url });
      }
    }
  };

  const updateUrl = (nextCity: string, nextRoute?: string, nextPlan?: boolean) => {
    const qp = new URLSearchParams();
    qp.set("city", nextCity);
    if (nextRoute) qp.set("route", nextRoute);
    if (nextPlan) qp.set("plan", "1");
    navigate(`/?${qp.toString()}`);
  };

  const closePlanner = () => {
    setActivePlan(null);
    setSelectedOptionIndex(0);
    setReturnToPlanOptionIndex(null);
    setTripDraft({
      fromInput: "",
      toInput: "",
      departureTime: "",
      optimizeBy: "fastest",
      submitted: null,
    });
    updateUrl(cityId, routeFilter, false);
  };

  // Build deduplicated grouped route hits + individual bus hits for the search dropdown
  const searchResults = useMemo(() => {
    const matches = searchQuery.data?.buses ?? [];
    const routeCounts = new Map<string, { route: string; count: number }>();
    const uniqueBuses: LiveBus[] = [];
    const seenVehicles = new Set<string>();

    for (const b of matches) {
      const rKey = b.route.trim().toUpperCase().replace(/\s+/g, "");
      if (rKey) {
        const cur = routeCounts.get(rKey);
        if (cur) {
          cur.count += 1;
        } else {
          routeCounts.set(rKey, { route: b.route.trim(), count: 1 });
        }
      }
      const vKey = `${b.vehicleLabel.trim().toUpperCase()}:${rKey}`;
      if (!seenVehicles.has(vKey)) {
        seenVehicles.add(vKey);
        uniqueBuses.push(b);
      }
    }

    const matchingRoutes = Array.from(routeCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    return {
      routes: matchingRoutes,
      buses: uniqueBuses.slice(0, 8),
      total: uniqueBuses.length,
    };
  }, [searchQuery.data]);

  const fitPlanOptionBounds = (plan: TripPlanResponse | null, optIdx: number) => {
    if (!plan || !map.current) return;
    const opt = plan.options[optIdx] ?? plan.options[0];
    const pts: [number, number][] = [];
    if (opt) {
      for (const leg of opt.legs) {
        for (const p of leg.path ?? []) {
          pts.push([p.lat, p.lng]);
        }
      }
    }
    if (plan.from) pts.push([plan.from.lat, plan.from.lng]);
    if (plan.to) pts.push([plan.to.lat, plan.to.lng]);
    if (pts.length >= 2) {
      map.current.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 14 });
    }
  };

  const handlePlanResolved = (plan: TripPlanResponse | null) => {
    setActivePlan(plan);
    setSelectedOptionIndex(0);
    fitPlanOptionBounds(plan, 0);
  };

  const handleSelectPlanOption = (index: number) => {
    setSelectedOptionIndex(index);
    fitPlanOptionBounds(activePlan, index);
  };

  const handleTrackPlanBus = (leg: TripPlanLeg, optionIndex: number) => {
    if (!leg.liveBusId || !leg.liveVehicleLabel || !leg.route) return;
    setSelectedStop(null);
    setSearchOpen(false);
    setFiltersOpen(false);
    setSelectedOptionIndex(optionIndex);
    setReturnToPlanOptionIndex(optionIndex);

    const liveMatch =
      buses.find((b) => b.id === leg.liveBusId) ??
      leg.liveBuses?.find((b) => b.id === leg.liveBusId) ??
      buses.find(
        (b) =>
          b.vehicleLabel.trim().toUpperCase() ===
          leg.liveVehicleLabel!.trim().toUpperCase(),
      );

    const targetBus: LiveBus | null =
      liveMatch ??
      (leg.liveLat != null && leg.liveLng != null
        ? {
            id: leg.liveBusId,
            cityId,
            route: leg.route,
            vehicleLabel: leg.liveVehicleLabel,
            lat: leg.liveLat,
            lng: leg.liveLng,
            bearing: null,
            speedKmh: null,
            status: "moving",
            wheelchairAccessible: false,
            routeTracked: false,
            track: [{ lat: leg.liveLat, lng: leg.liveLng }],
            updatedSecondsAgo: 0,
            timestamp: new Date().toISOString(),
          }
        : null);

    if (!targetBus) return;

    setSelectedId(targetBus.id);
    setSelectedBusSnapshot(targetBus);
    setMobileSheetSnap("half");

    // Wait one animation frame after the panel swap so ResizeObserver's invalidateSize()
    // cannot abort the camera pan/zoom, and focus the bus's actual current marker position.
    requestAnimationFrame(() => {
      const m = map.current;
      if (!m) return;
      m.invalidateSize({ animate: false });
      const liveMk = markersRef.current.get(targetBus.id);
      const pos = liveMk ? liveMk.getLatLng() : L.latLng(targetBus.lat, targetBus.lng);
      focusPointForViewport(m, pos.lat, pos.lng, 15, {
        animate: true,
        duration: 0.6,
        sheetOpen: true,
      });
    });
  };

  const handleBackToTripResults = () => {
    const targetIdx = returnToPlanOptionIndex ?? selectedOptionIndex;
    setSelectedId(null);
    setSelectedBusSnapshot(null);
    setReturnToPlanOptionIndex(null);
    setSelectedOptionIndex(targetIdx);
    setMobileSheetSnap("half");
    if (!plannerOpen) {
      updateUrl(cityId, undefined, true);
    }
    if (activePlan) {
      fitPlanOptionBounds(activePlan, targetIdx);
    }
  };

  const jumpToBus = (bus: LiveBus) => {
    setSearchOpen(false);
    setSearchPromptActive(false);
    setFiltersOpen(false);
    setSelectedStop(null);
    setActivePlan(null);
    setSelectedOptionIndex(0);
    setSearchText(bus.route);
    updateUrl(cityId, bus.route, false);
    setSelectedId(bus.id);
    setSelectedBusSnapshot(bus);
    setMobileSheetSnap("half");
    if (map.current) {
      focusPointForViewport(map.current, bus.lat, bus.lng, 15, {
        animate: true,
        duration: 0.7,
        sheetOpen: true,
      });
    }
  };

  const jumpToStop = (stop: LiveStopMatch) => {
    setSearchOpen(false);
    setSearchPromptActive(false);
    setFiltersOpen(false);
    setActivePlan(null);
    setSelectedOptionIndex(0);
    setSelectedId(null);
    setSelectedBusSnapshot(null);
    setSelectedStop(stop);
    setMobileSheetSnap("half");
    setSearchText(stop.name);
    if (routeFilter || plannerOpen) updateUrl(cityId, undefined, false);
    if (map.current) {
      focusPointForViewport(map.current, stop.lat, stop.lng, 15, {
        animate: true,
        duration: 0.7,
        sheetOpen: true,
      });
    }
  };

  const jumpToStopBus = (stopBus: StopLiveBus) => {
    const liveMatch = buses.find(
      (b) => b.vehicleLabel.toUpperCase() === stopBus.vehicleLabel.toUpperCase(),
    );
    if (liveMatch) {
      jumpToBus(liveMatch);
      return;
    }
    setSelectedStop(null);
    updateUrl(cityId, stopBus.route);
    if (stopBus.lat != null && stopBus.lng != null) {
      const synthetic: LiveBus = {
        id: stopBus.id,
        cityId,
        route: stopBus.route,
        vehicleLabel: stopBus.vehicleLabel,
        lat: stopBus.lat,
        lng: stopBus.lng,
        bearing: null,
        speedKmh: null,
        status: "moving",
        wheelchairAccessible: stopBus.lowFloor,
        routeTracked: false,
        track: [{ lat: stopBus.lat, lng: stopBus.lng }],
        updatedSecondsAgo: 0,
        timestamp: new Date().toISOString(),
      };
      setSelectedId(synthetic.id);
      setSelectedBusSnapshot(synthetic);
      setMobileSheetSnap("half");
      if (map.current) {
        focusPointForViewport(map.current, stopBus.lat, stopBus.lng, 15, {
          animate: true,
          duration: 0.7,
          sheetOpen: true,
        });
      }
    }
  };

  const jumpToRoute = (routeCode: string) => {
    setSearchOpen(false);
    setSearchPromptActive(false);
    setFiltersOpen(false);
    setActivePlan(null);
    setSelectedOptionIndex(0);
    setSelectedStop(null);
    setSearchText(routeCode);
    setSelectedId(null);
    setSelectedBusSnapshot(null);
    autoFitRouteKeyRef.current = null;
    updateUrl(cityId, routeCode, false);
    const matching = (searchQuery.data?.buses ?? []).filter(
      (b) => b.route === routeCode,
    );
    if (map.current && matching.length > 0) {
      if (matching.length === 1) {
        map.current.flyTo([matching[0].lat, matching[0].lng], 14, { duration: 0.7 });
      } else {
        const latLngs = matching.map((b) => [b.lat, b.lng] as [number, number]);
        map.current.fitBounds(L.latLngBounds(latLngs), {
          padding: [64, 64],
          maxZoom: 14,
        });
      }
    }
  };

  const clearSearch = () => {
    setSearchText("");
    setDebouncedQuery("");
    setSearchOpen(false);
    setSelectedStop(null);
    if (routeFilter) updateUrl(cityId, undefined);
  };

  // Clamp hover card inside map container
  const hoverCardStyle = useMemo(() => {
    if (!hoverAnchor || !mapEl.current) return null;
    const rect = mapEl.current.getBoundingClientRect();
    const cardW = 272;
    const margin = 12;
    const clampedX = Math.max(
      cardW / 2 + margin,
      Math.min(rect.width - cardW / 2 - margin, hoverAnchor.x),
    );
    const placeBelow = hoverAnchor.y < 220;
    return {
      left: `${clampedX}px`,
      top: `${placeBelow ? hoverAnchor.y + 34 : hoverAnchor.y - 46}px`,
      transform: placeBelow ? "translate(-50%, 0)" : "translate(-50%, -100%)",
    };
  }, [hoverAnchor]);

  return (
    <div className="relative flex flex-1 flex-col md:flex-row">
      <div className="relative min-h-[65dvh] flex-1">
        <div ref={mapEl} className="absolute inset-0" data-testid="map-live" />

        {/* Interactive monochrome hover card showing real live route-tracked bus telemetry */}
        {hoverAnchor && hoverCardStyle && (
          <div
            style={hoverCardStyle}
            className="pointer-events-auto absolute z-[900] w-[272px] rounded-md border border-foreground bg-background/98 p-3.5 text-foreground shadow-[0_18px_40px_-14px_rgba(0,0,0,.38)] backdrop-blur-sm"
            data-testid="bus-hover-card"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-7 min-w-10 items-center justify-center rounded-sm bg-foreground px-1.5 font-mono text-[13px] font-bold text-background">
                  {hoverAnchor.bus.route}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-semibold leading-tight">
                    Public bus {hoverAnchor.bus.vehicleLabel}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {activeCity
                      ? `${activeCity.name} · ${activeCity.operator}`
                      : "Live GPS"}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={cn(
                    "shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[.08em]",
                    hoverAnchor.bus.status === "stopped"
                      ? "border border-foreground bg-background text-foreground"
                      : "bg-foreground text-background",
                  )}
                >
                  {LIVE_STATUS_LABEL[hoverAnchor.bus.status]}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoveredId(null);
                    setHoverAnchor(null);
                  }}
                  aria-label="Close public bus preview"
                  data-testid="button-close-hover-card"
                  className="grid h-5 w-5 place-items-center rounded-full border border-foreground/20 text-foreground/75 transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-foreground/10 pt-2.5 text-[11px]">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  Heading
                </div>
                <div className="mt-1 flex items-center gap-1 font-semibold tnum">
                  <Navigation className="h-3 w-3 shrink-0" />
                  <span>{compassFromBearing(hoverAnchor.bus.bearing)}</span>
                </div>
              </div>

              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
                  Speed
                </div>
                <div className="mt-1 flex items-center gap-1 font-semibold tnum">
                  <Gauge className="h-3 w-3 shrink-0" />
                  <span>
                    {hoverAnchor.bus.speedKmh != null
                      ? `${hoverAnchor.bus.speedKmh} km/h`
                      : hoverAnchor.bus.status === "stopped"
                        ? "0 km/h"
                        : "On route"}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between border-t border-foreground/10 pt-2 text-[11px] tnum">
              <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <Radio className="h-3 w-3" />{" "}
                {hoverAnchor.bus.routeTracked
                  ? "Route-snapped GPS"
                  : "Last GPS fix"}
              </span>
              <span className="font-semibold">
                {formatSecondsAgo(hoverAnchor.bus.updatedSecondsAgo)}
              </span>
            </div>

            {hoverAnchor.bus.wheelchairAccessible && (
              <div className="mt-2 inline-flex items-center gap-1 rounded-sm border border-foreground/20 px-1.5 py-0.5 text-[10px] font-semibold">
                <Accessibility className="h-3 w-3" /> Wheelchair accessible
              </div>
            )}

            <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Paused on hover · Click for details</span>
              <span className="font-mono font-semibold text-foreground">
                GTFS-RT
              </span>
            </div>
          </div>
        )}

        {/* Decluttered Top HUD: Unified City + Search + Filters Bar */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[500] space-y-1.5 p-2 sm:space-y-2 sm:p-3">
          <div className="pointer-events-auto flex flex-wrap items-center gap-2">
            {/* Unified monochrome bar: City selector | Search input */}
            <div
              className={cn(
                "sq-search-shell relative w-full max-w-[580px] rounded-full sm:w-[540px]",
                searchPromptActive && "sq-zoom-active z-[960]",
              )}
              data-testid="unified-search-bar"
            >
              {/* Soft outer rainbow halo when search prompt is active */}
              {searchPromptActive && (
                <div
                  aria-hidden="true"
                  className="sq-rainbow-bg pointer-events-none absolute -inset-1.5 rounded-full opacity-60 blur-md"
                />
              )}

              {/* Crisp animated rainbow edge wrapper (or clean monochrome border) */}
              <div
                className={cn(
                  "relative rounded-full p-[2.5px] transition-all duration-300",
                  searchPromptActive
                    ? "sq-rainbow-bg shadow-[0_14px_34px_-12px_rgba(0,0,0,.35)]"
                    : "bg-foreground shadow-[0_10px_28px_-14px_rgba(0,0,0,.35)]",
                )}
              >
                <div className="relative flex h-10 w-full items-center rounded-full bg-background/95 backdrop-blur-sm">
                  {/* On phones the city chip gives way to the search field. */}
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className={cn(
                        "group flex h-10 shrink-0 items-center gap-1.5 rounded-l-full bg-foreground text-[13px] font-bold text-background outline-none transition-[padding] duration-300 focus-visible:ring-2 focus-visible:ring-green-500 sm:pl-4 sm:pr-3",
                        searchFocused || searchText ? "pl-3.5 pr-2.5" : "pl-4 pr-3",
                      )}
                      data-testid="select-live-city"
                      aria-label={`Live feed city: ${activeCity?.name ?? "loading"}`}
                    >
                      {(searchFocused || searchText) && (
                        <MapPin className="h-4 w-4 sm:hidden" aria-hidden="true" />
                      )}
                      <span
                        className={cn(
                          "max-w-[6.5rem] truncate sm:max-w-none",
                          (searchFocused || searchText) && "hidden sm:inline",
                        )}
                      >
                        {activeCity?.name ?? "City"}
                        {activeCity && <span className="hidden sm:inline"> ({activeCity.operator})</span>}
                      </span>
                      <ChevronDown
                        className="h-3.5 w-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                        aria-hidden="true"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      sideOffset={10}
                      className="z-[2100] w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border-foreground/10 bg-background p-1.5 text-foreground shadow-[0_24px_50px_-16px_rgba(0,0,0,.35)]"
                    >
                      <DropdownMenuLabel className="px-3 pb-1.5 pt-2 text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground">
                        Choose your city
                      </DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={cityId}
                        onValueChange={(next) => {
                          saveCity(next);
                          updateUrl(next, undefined, plannerOpen);
                        }}
                      >
                        {(citiesQuery.data ?? []).map((c) => (
                          <DropdownMenuRadioItem
                            key={c.id}
                            value={c.id}
                            className="cursor-pointer rounded-xl py-2.5 pl-8 pr-3 focus:bg-foreground/[0.06] focus:text-foreground data-[state=checked]:bg-green-600/10 [&>span:first-child]:left-3 [&>span:first-child]:text-green-600"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-[13px] font-bold leading-tight">{c.name}</span>
                              <span className="block truncate text-[11px] font-medium text-muted-foreground">
                                {c.operator}
                              </span>
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <div className="relative flex min-w-0 flex-1 items-center">
                    <Search className="pointer-events-none ml-3 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchText}
                      onFocus={() => {
                        setSearchFocused(true);
                        setSearchOpen(true);
                        setFiltersOpen(false);
                      }}
                      onBlur={() => setSearchFocused(false)}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setSearchOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setSearchOpen(false);
                          setSearchPromptActive(false);
                        }
                        if (e.key === "Enter") {
                          if (searchResults.routes[0]) {
                            jumpToRoute(searchResults.routes[0].route);
                          } else if (searchResults.buses[0]) {
                            jumpToBus(searchResults.buses[0]);
                          } else if (stopSearchQuery.data?.[0]) {
                            jumpToStop(stopSearchQuery.data[0]);
                          }
                        }
                      }}
                      placeholder={
                        window.matchMedia("(max-width: 639px)").matches
                          ? "Route or stop"
                          : `Search ${activeCity?.name ?? "city"} public bus, route, or stop`
                      }
                      className="h-10 w-full rounded-r-full bg-transparent pl-2 pr-8 text-[13px] font-medium outline-none placeholder:text-muted-foreground/70"
                      data-testid="input-search-bus"
                      aria-label="Search for a specific public bus, route, or stop"
                    />
                    {(searchText || routeFilter || selectedStop) && (
                      <button
                        type="button"
                        onClick={clearSearch}
                        className="absolute right-2.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full hover:bg-foreground hover:text-background"
                        data-testid="button-clear-search"
                        aria-label="Clear search"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Prompt pill shown beneath the glowing search bar until user starts typing */}
              {searchPromptActive && !searchText.trim() && (
                <div
                  className="rise absolute left-4 top-13 z-[950] inline-flex items-center gap-2 rounded-full border border-foreground/20 bg-background/95 px-3 py-1 text-[11px] font-semibold text-foreground shadow-md backdrop-blur-sm"
                  data-testid="search-prompt-hint"
                >
                  <span>Type a route number (e.g. 21G, 49) or a public bus stop name…</span>
                  <button
                    type="button"
                    onClick={() => setSearchPromptActive(false)}
                    className="rounded-full p-0.5 hover:bg-foreground hover:text-background"
                    aria-label="Dismiss search prompt"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Live search results popover (Stops + Routes + Specific Buses) */}
              {searchOpen && debouncedQuery.length >= 1 && (
                <div
                  className="absolute left-0 right-0 top-12 z-[950] max-h-[380px] overflow-y-auto rounded-md border border-foreground bg-background shadow-[0_18px_40px_-14px_rgba(0,0,0,.4)]"
                  data-testid="search-results-dropdown"
                >
                  {searchQuery.isLoading && stopSearchQuery.isLoading ? (
                    <div className="px-3 py-3 text-[12px] text-muted-foreground">
                      Searching live {activeCity?.name} fleet &amp; stops…
                    </div>
                  ) : searchResults.total === 0 && (stopSearchQuery.data?.length ?? 0) === 0 ? (
                    <div className="px-3 py-3 text-[12px] text-muted-foreground">
                      No active public bus, route, or stop matching "{debouncedQuery}" in{" "}
                      {activeCity?.name}.
                    </div>
                  ) : (
                    <>
                      {(stopSearchQuery.data?.length ?? 0) > 0 && (
                        <div className="border-b border-foreground/10 p-1.5">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                            Matching public bus stops
                          </div>
                          {(stopSearchQuery.data ?? []).slice(0, 5).map((st) => (
                            <button
                              key={`${st.id}-${st.name}`}
                              type="button"
                              onClick={() => jumpToStop(st)}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] font-semibold transition-colors hover:bg-foreground hover:text-background"
                              data-testid={`search-stop-${st.id}`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <MapPin className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{st.name}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {searchResults.routes.length > 0 && (
                        <div className="border-b border-foreground/10 p-1.5">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                            Matching routes
                          </div>
                          {searchResults.routes.map((r) => (
                            <button
                              key={r.route}
                              type="button"
                              onClick={() => jumpToRoute(r.route)}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-[12px] font-semibold transition-colors hover:bg-foreground hover:text-background"
                              data-testid={`search-route-${r.route}`}
                            >
                              <span className="font-mono">Route {r.route}</span>
                              <span className="text-[11px] opacity-70 tnum">
                                {r.count} live
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {searchResults.buses.length > 0 && (
                        <div className="p-1.5">
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                            Specific public buses ({searchResults.total})
                          </div>
                          {searchResults.buses.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => jumpToBus(b)}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-foreground hover:text-background"
                              data-testid={`search-bus-${b.vehicleLabel}`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <Bus className="h-3.5 w-3.5 shrink-0" />
                                <span className="font-mono font-bold">
                                  {b.route}
                                </span>
                                <span className="truncate opacity-70">
                                  {b.vehicleLabel}
                                </span>
                              </span>
                              <span className="shrink-0 text-[10px] font-semibold uppercase opacity-70 tnum">
                                {LIVE_STATUS_LABEL[b.status]} ·{" "}
                                {formatSecondsAgo(b.updatedSecondsAgo)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Aggregated Filters & Map Controls Popover */}
            {(() => {
              const activeFilterCount =
                (routeFilter ? 1 : 0) + (status ? 1 : 0) + (!motionLive ? 1 : 0);
              return (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setFiltersOpen((v) => !v);
                      setSearchOpen(false);
                    }}
                    data-testid="button-open-filters"
                    className={cn(
                      "inline-flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold shadow-[0_10px_28px_-14px_rgba(0,0,0,.35)] backdrop-blur-sm transition-colors",
                      filtersOpen || activeFilterCount > 0
                        ? "border-foreground bg-foreground text-background"
                        : "border-foreground/25 bg-background/95 text-foreground hover:border-foreground",
                    )}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Filters</span>
                    {activeFilterCount > 0 && (
                      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-background px-1 text-[10px] font-bold text-foreground tnum">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>

                  {filtersOpen && (
                    <div
                      className="absolute left-0 top-12 z-[950] w-[280px] rounded-md border border-foreground bg-background p-4 shadow-[0_18px_40px_-14px_rgba(0,0,0,.4)]"
                      data-testid="filters-popover"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                          Map Filters
                        </span>
                        {activeFilterCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatus(undefined);
                              setMotionLive(true);
                              setSearchText("");
                              setDebouncedQuery("");
                              setActivePlan(null);
                              setSelectedStop(null);
                              if (routeFilter) updateUrl(cityId, undefined, plannerOpen);
                            }}
                            className="text-[11px] font-semibold underline"
                          >
                            Reset all
                          </button>
                        )}
                      </div>

                      {/* Route filter */}
                      <div className="mt-3">
                        <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                          Route
                        </label>
                        <div className="relative">
                          <select
                            value={routeFilter ?? ""}
                            onChange={(e) => {
                              const nextRoute = e.target.value || undefined;
                              setActivePlan(null);
                              setSelectedOptionIndex(0);
                              setSelectedStop(null);
                              setSearchText(nextRoute ?? "");
                              autoFitRouteKeyRef.current = null;
                              updateUrl(cityId, nextRoute, false);
                            }}
                            className="h-9 w-full appearance-none rounded-md border border-foreground/30 bg-background pl-3 pr-8 text-[13px] font-semibold outline-none focus:border-foreground"
                            data-testid="select-route-filter"
                            aria-label="Route filter"
                          >
                            <option value="">No route selected</option>
                            {(routesQuery.data ?? []).slice(0, 80).map((r) => (
                              <option key={r.route} value={r.route}>
                                Route {r.route} ({r.activeBuses} live)
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground" />
                        </div>
                      </div>

                      {/* Vehicle status segmented control */}
                      <div className="mt-3.5">
                        <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                          Vehicle status
                        </div>
                        <div className="grid grid-cols-3 rounded-md border border-foreground/20 p-0.5">
                          <button
                            type="button"
                            onClick={() => setStatus(undefined)}
                            className={cn(
                              "rounded py-1.5 text-[12px] font-semibold transition-colors",
                              !status
                                ? "bg-foreground text-background"
                                : "text-foreground/70 hover:text-foreground",
                            )}
                          >
                            All
                          </button>
                          {LIVE_STATUSES.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setStatus(status === s ? undefined : s)}
                              data-testid={`filter-status-${s}`}
                              className={cn(
                                "rounded py-1.5 text-[12px] font-semibold transition-colors",
                                status === s
                                  ? "bg-foreground text-background"
                                  : "text-foreground/70 hover:text-foreground",
                              )}
                            >
                              {LIVE_STATUS_LABEL[s]}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Live motion toggle */}
                      <div className="mt-3.5 flex items-center justify-between border-t border-foreground/10 pt-3">
                        <span className="text-[12px] font-semibold">Live GPS motion</span>
                        <button
                          type="button"
                          onClick={() => setMotionLive((v) => !v)}
                          data-testid="button-toggle-motion"
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors",
                            motionLive
                              ? "border-foreground bg-foreground text-background"
                              : "border-foreground/30 bg-background text-foreground",
                          )}
                        >
                          {motionLive ? (
                            <>
                              <Pause className="h-3 w-3" /> Running
                            </>
                          ) : (
                            <>
                              <Play className="h-3 w-3" /> Paused
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Active filter chips (only shown when a filter is actually applied) */}
          {(routeFilter || status || !motionLive) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {routeFilter && (
                <button
                  type="button"
                  onClick={() => clearSearch()}
                  className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-foreground bg-background/95 px-2.5 py-1 text-[11px] font-semibold hover:bg-foreground hover:text-background"
                  data-testid="button-clear-route-filter"
                >
                  <X className="h-3 w-3" /> Route {routeFilter}
                </button>
              )}
              {status && (
                <button
                  type="button"
                  onClick={() => setStatus(undefined)}
                  className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-foreground bg-background/95 px-2.5 py-1 text-[11px] font-semibold hover:bg-foreground hover:text-background"
                >
                  <X className="h-3 w-3" /> {LIVE_STATUS_LABEL[status]}
                </button>
              )}
              {!motionLive && (
                <button
                  type="button"
                  onClick={() => setMotionLive(true)}
                  className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-foreground bg-background/95 px-2.5 py-1 text-[11px] font-semibold hover:bg-foreground hover:text-background"
                >
                  <Play className="h-3 w-3" /> Motion paused
                </button>
              )}
            </div>
          )}

          <FeedOutageBanner cityId={cityId} className="pointer-events-auto max-w-xl" />

          {/* Day-of-week after-hours bus service notice on Live map */}
          {serviceStatus &&
            !serviceStatus.isRunning &&
            dismissedServiceBannerCity !== cityId && (
              <ServiceHoursBanner
                status={serviceStatus}
                variant="floating"
                onDismiss={() => setDismissedServiceBannerCity(cityId)}
                testId="live-service-stopped-banner"
                className="max-w-xl"
              />
            )}

          {busesQuery.isError && (
            <div className="pointer-events-auto flex items-center gap-3 rounded-md border border-foreground bg-background px-3 py-2 text-[13px]">
              Live GTFS-RT feed momentarily unreachable.
              <button
                onClick={() => busesQuery.refetch()}
                className="font-semibold underline"
                data-testid="button-retry"
              >
                Retry
              </button>
            </div>
          )}

          {hasActiveSelection &&
            !busesQuery.isLoading &&
            !stopBusesQuery.isLoading &&
            !busesQuery.isError &&
            buses.length === 0 && (
              <div
                className="pointer-events-auto max-w-xs rounded-md border border-foreground/15 bg-background/95 p-3 text-[13px]"
                data-testid="empty-buses"
              >
                <div className="font-semibold">No live public buses currently active.</div>
                <div className="text-muted-foreground">
                  Try another route, stop, or clear your active filter.
                </div>
              </div>
            )}
        </div>

        {/* Default Map Instruction Overlay (shown when no route, stop, or trip is selected) */}
        {!hasActiveSelection && !plannerOpen && !searchPromptActive && (
          <div
            className="pointer-events-none absolute inset-0 z-[420] flex items-center justify-center p-4"
            data-testid="map-search-overlay"
          >
            <div className="pointer-events-auto w-full max-w-[400px] rounded-lg border border-foreground bg-background/95 p-6 text-center shadow-[0_24px_60px_-20px_rgba(0,0,0,.35)] backdrop-blur-md">
              <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-foreground text-background">
                <Search className="h-4 w-4" />
              </div>
              <div className="mt-3 text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">
                {activeCity
                  ? `${activeCity.name} · ${activeCity.operator}`
                  : "Live Transit Map"}
              </div>
              <h2 className="mt-1 text-xl font-extrabold tracking-[-0.03em]">
                Search for a route or public bus stop
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                Enter a route number, public bus ID, or stop name in the search bar above — or
                find your optimal public bus route — to display the live public buses serving that
                route or stop.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSearchPromptActive(true);
                    setSearchOpen(true);
                    searchInputRef.current?.focus();
                    setTimeout(() => searchInputRef.current?.focus(), 60);
                  }}
                  data-testid="button-overlay-focus-search"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-bold text-background transition-opacity hover:opacity-90"
                >
                  <Search className="h-3.5 w-3.5" /> Search route or stop
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSearchPromptActive(false);
                    updateUrl(cityId, routeFilter, true);
                  }}
                  data-testid="button-overlay-plan-trip"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-foreground bg-background px-4 text-[13px] font-semibold text-foreground transition-colors hover:bg-foreground hover:text-background"
                >
                  <Navigation className="h-3.5 w-3.5" /> Find your optimal public bus route
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Quiet bottom-right live fleet status badge (hidden on mobile when a bottom sheet is open so it never overlaps) */}
        <div
          className={cn(
            "pointer-events-none absolute bottom-7 right-3 z-[450]",
            (selected || selectedStop || plannerOpen) && "hidden md:block",
          )}
        >
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-foreground/95 px-3 py-1.5 text-[11px] font-medium text-background shadow-md backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-green-400 live-dot" />
            <span className="tnum" data-testid="text-active-count">
              {!hasActiveSelection
                ? `${activeCity?.name ?? "Live"} · Search a route or stop`
                : busesQuery.isLoading || (selectedStop && stopBusesQuery.isLoading)
                  ? "Loading live public buses…"
                  : plannedPrimaryRoutes.length > 0
                    ? `Planned ${plannedPrimaryRoutes.map((r) => `Route ${r}`).join(" + ")} · ${buses.length} live`
                    : selectedStop
                      ? `${selectedStop.name} · ${buses.length} live`
                      : routeFilter
                        ? `Route ${routeFilter} · ${buses.length} live`
                        : `${buses.length} live`}
            </span>
            {(busesQuery.isFetching || stopBusesQuery.isFetching) && (
              <RefreshCw className="h-3 w-3 animate-spin opacity-70" />
            )}
          </div>
        </div>
      </div>

      {/* Fastest Source -> Destination Trip Planner Side Panel */}
      {plannerOpen && !selected && (
        <TripPlannerPanel
          cityId={cityId}
          cityName={activeCity?.name ?? cityId}
          draft={tripDraft}
          onDraftChange={setTripDraft}
          selectedOptionIndex={selectedOptionIndex}
          onSelectOptionIndex={handleSelectPlanOption}
          onPlanResolved={(plan) => {
            handlePlanResolved(plan);
            if (plan && plan.options.length > 0) {
              setMobileSheetSnap("half");
            }
          }}
          onTrackLiveBus={handleTrackPlanBus}
          onFilterRoute={(rt) => {
            closePlanner();
            jumpToRoute(rt);
          }}
          onClose={closePlanner}
          mobileSnap={mobileSheetSnap}
          onMobileSnapChange={setMobileSheetSnap}
        />
      )}

      {/* Selected Stop Serving Routes & Live Buses Side Panel */}
      {selectedStop && !selected && !plannerOpen && (
        <MobileBottomSheet
          snap={mobileSheetSnap}
          onSnapChange={setMobileSheetSnap}
          testId="panel-stop-buses-sheet"
          onClose={() => setSelectedStop(null)}
          mobileHeader={
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                <MapPin className="h-3 w-3 shrink-0 text-green-600" />
                <span className="truncate">{activeCity?.name} · Public Bus Stop</span>
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="truncate text-[14px] font-extrabold tracking-[-0.02em] text-foreground">
                  {stopBusesQuery.data?.stop.name ?? selectedStop.name}
                </span>
                {stopBusesQuery.data && (
                  <span className="shrink-0 rounded-full bg-green-600/12 px-2 py-0.5 font-mono text-[10px] font-bold text-green-700 tnum">
                    {stopBusesQuery.data.buses.length} live
                  </span>
                )}
              </div>
            </div>
          }
          footer={
            <button
              type="button"
              onClick={() => setSelectedStop(null)}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-foreground bg-background text-[13px] font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
              data-testid="button-close-stop-panel"
            >
              <X className="h-4 w-4" /> Close
            </button>
          }
        >
          <div className="rise p-4 md:p-5" data-testid="panel-stop-buses">
            <div className="hidden items-start justify-between gap-2 md:flex">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 text-foreground" />
                  {activeCity?.name} · Public Bus Stop
                </div>
                <h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-[-0.03em]">
                  {stopBusesQuery.data?.stop.name ?? selectedStop.name}
                </h2>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green-600 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.08em] text-white">
                Stop
              </span>
            </div>

            {stopBusesQuery.isLoading ? (
              <div className="mt-6 text-[13px] text-muted-foreground">
                Loading routes &amp; live public buses serving this stop…
              </div>
            ) : !stopBusesQuery.data ||
              (stopBusesQuery.data.routes.length === 0 &&
                stopBusesQuery.data.buses.length === 0) ? (
              <div className="mt-6 rounded-md border border-foreground/15 p-3 text-[13px] text-muted-foreground">
                No live public buses are currently approaching this stop.
              </div>
            ) : (
              <>
                <div className="mt-5 border-t border-foreground/10 pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                    Routes serving this stop ({stopBusesQuery.data.routes.length})
                  </div>
                  <div className="mt-2 space-y-1">
                    {stopBusesQuery.data.routes.slice(0, 14).map((rt) => (
                      <button
                        key={`${rt.route}-${rt.towards}`}
                        type="button"
                        onClick={() => jumpToRoute(rt.route)}
                        className="flex w-full items-center justify-between gap-2 rounded border border-foreground/10 px-2.5 py-2 text-left transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[13px] font-bold">
                            Route {rt.route}
                          </div>
                          <div className="truncate text-[11px] opacity-70">
                            → {rt.towards}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] tnum">
                          <div className="font-bold">
                            {rt.nextEtaMin != null
                              ? rt.nextEtaMin === 0
                                ? "Arriving"
                                : `in ${rt.nextEtaMin}m`
                              : "Live"}
                          </div>
                          <div className="opacity-65">{rt.liveBusesCount} live</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-5 border-t border-foreground/10 pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                    Live public buses approaching ({stopBusesQuery.data.buses.length})
                  </div>
                  <div className="mt-2 space-y-1">
                    {stopBusesQuery.data.buses.slice(0, 15).map((sb) => (
                      <button
                        key={`${sb.id}-${sb.route}`}
                        type="button"
                        onClick={() => jumpToStopBus(sb)}
                        className="flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-left transition-colors hover:bg-foreground hover:text-background"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Bus className="h-3.5 w-3.5 shrink-0" />
                          <span className="min-w-0">
                            <span className="block truncate text-[12px] font-bold">
                              <span className="font-mono">{sb.route}</span> · {sb.vehicleLabel}
                            </span>
                            <span className="block truncate text-[11px] opacity-70">
                              → {sb.towards}
                            </span>
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-bold tnum">
                          <Clock className="h-3 w-3 opacity-60" />
                          {sb.inMin != null ? (sb.inMin === 0 ? "Now" : `${sb.inMin}m`) : "Live"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </MobileBottomSheet>
      )}

      {/* Selected Live Bus Telemetry + Real-Time Route Stops Progress Panel */}
      {selected && (() => {
        const displayRouteCode = journey?.available
          ? journey.resolvedRoute
          : selected.route;
        const nextStop = journey?.available
          ? journey.stops.find((s) => s.status === "next")
          : undefined;
        const canReturnToTripResults = Boolean(
          activePlan && (returnToPlanOptionIndex != null || plannerOpen),
        );
        const closeBusDetail = () => {
          if (canReturnToTripResults) {
            handleBackToTripResults();
            return;
          }
          setSelectedId(null);
          setSelectedBusSnapshot(null);
          if (busParam) {
            handledBusParamKeyRef.current = null;
            updateUrl(cityId, routeFilter, false);
          }
        };

        return (
        <MobileBottomSheet
          snap={mobileSheetSnap}
          onSnapChange={setMobileSheetSnap}
          testId={`panel-bus-sheet-${selected.id}`}
          onClose={closeBusDetail}
          mobileHeader={
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 min-w-11 shrink-0 items-center justify-center rounded-md bg-foreground px-2 font-mono text-[14px] font-bold text-background">
                {displayRouteCode}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate text-[12px] font-bold text-foreground">
                  <span className="truncate">Public bus {selected.vehicleLabel}</span>
                  <span className="shrink-0 rounded-sm bg-green-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[.06em] text-white">
                    {LIVE_STATUS_LABEL[selected.status]}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground tnum">
                  {nextStop
                    ? `Next: ${nextStop.name}${nextStop.etaMin != null ? ` (~${nextStop.etaMin}min)` : ""}`
                    : `${activeCity?.name ?? "Live"} · Ping ${formatSecondsAgo(selected.updatedSecondsAgo)}`}
                </div>
              </div>
            </div>
          }
          footer={
            <button
              type="button"
              onClick={closeBusDetail}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-foreground bg-background text-[13px] font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
              data-testid="button-close-detail"
            >
              {canReturnToTripResults ? (
                <>
                  <ArrowLeft className="h-4 w-4" /> Back to route results
                </>
              ) : (
                <>
                  <X className="h-4 w-4" /> Close
                </>
              )}
            </button>
          }
        >
          <div
            className="rise p-4 md:p-5"
            data-testid={`panel-bus-${selected.id}`}
          >
            {canReturnToTripResults && (
              <button
                type="button"
                onClick={handleBackToTripResults}
                data-testid="button-back-to-trip-results"
                className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-foreground/25 bg-foreground/[0.04] px-3 py-1.5 text-[12px] font-bold text-foreground transition-colors hover:border-foreground hover:bg-foreground hover:text-background"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to route results
              </button>
            )}
            <div className="hidden items-start justify-between gap-2 md:flex">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                  {activeCity?.name} · {activeCity?.operator}
                </div>
                <div
                  className="mt-1 font-mono text-[38px] font-medium leading-none tracking-[-0.04em]"
                  data-testid="text-selected-route"
                >
                  {displayRouteCode}
                </div>
                <div className="mt-1 text-[13px] text-muted-foreground">
                  Vehicle {selected.vehicleLabel}
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green-600 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.08em] text-white">
                <span className="h-1.5 w-1.5 rounded-full bg-white" /> Selected
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 md:mt-4">
              <span className="inline-flex items-center gap-1.5 bg-foreground px-2.5 py-1 text-[11px] font-bold uppercase tracking-[.1em] text-background">
                {LIVE_STATUS_LABEL[selected.status]}
              </span>
              {selected.routeTracked && (
                <span className="inline-flex items-center gap-1 border border-green-600 px-2 py-1 text-[11px] font-semibold text-green-700">
                  On live route
                </span>
              )}
              {selected.wheelchairAccessible && (
                <span className="inline-flex items-center gap-1 border border-foreground px-2 py-1 text-[11px] font-semibold">
                  <Accessibility className="h-3.5 w-3.5" /> Accessible
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setHoveredId(null);
                setHoverAnchor(null);
                setSelectedBusSnapshot(selected);
                const isMobile =
                  typeof window !== "undefined" && window.innerWidth < 768;
                if (isMobile) {
                  setMobileSheetSnap("peek");
                }
                requestAnimationFrame(() => {
                  const m = map.current;
                  if (!m) return;
                  m.invalidateSize({ animate: false });
                  const liveMk = markersRef.current.get(selected.id);
                  if (liveMk) {
                    liveMk.setZIndexOffset(1500);
                    liveMk.setOpacity(1);
                  }
                  const pos = liveMk
                    ? liveMk.getLatLng()
                    : L.latLng(selected.lat, selected.lng);
                  focusPointForViewport(m, pos.lat, pos.lng, 16, {
                    animate: true,
                    duration: 0.55,
                    sheetOpen: false,
                  });
                });
              }}
              data-testid="button-find-bus-on-map"
              className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-green-600 px-3 text-[12.5px] font-bold text-white transition-opacity hover:opacity-90"
            >
              <MapPin className="h-3.5 w-3.5" />
              Find Public Bus {selected.vehicleLabel} on Map
            </button>
            <button
              type="button"
              onClick={() => void shareBus(selected)}
              data-testid="button-share-bus"
              className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-foreground/30 px-3 text-[12.5px] font-bold transition-colors hover:border-foreground"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share this public bus
            </button>

            <dl className="mt-4 grid grid-cols-2 border-t border-foreground/10">
              {[
                ["Last GPS ping", formatSecondsAgo(selected.updatedSecondsAgo)],
                ["Heading", compassFromBearing(selected.bearing)],
                [
                  "Speed",
                  selected.speedKmh != null
                    ? `${selected.speedKmh} km/h${selected.status === "moving" && selected.speedKmh < 2 ? " at last ping" : ""}`
                    : selected.status === "stopped"
                      ? "0 km/h"
                      : "On route",
                ],
                [
                  "Coordinates",
                  `${selected.lat.toFixed(4)}, ${selected.lng.toFixed(4)}`,
                ],
              ].map(([k, v]) => (
                <div
                  key={k}
                  className="border-b border-foreground/10 py-2.5 odd:pr-3 even:border-l even:pl-3"
                >
                  <dt className="text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                    {k}
                  </dt>
                  <dd className="mt-0.5 text-[13px] font-semibold tnum">{v}</dd>
                </div>
              ))}
            </dl>

            {/* Vehicle Class, Comfort & Live Crowding Feasibility Status */}
            <div className="mt-4 rounded-md border border-foreground/12 bg-foreground/[0.02] p-3">
              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-foreground" />
                  Crowding &amp; Vehicle Specs
                </span>
                {journey?.service && (
                  <span className="font-mono font-bold text-foreground">
                    {journey.service}
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {journey?.ac && (
                  <span className="rounded-sm bg-foreground px-2 py-0.5 text-[10px] font-bold uppercase text-background">
                    AC
                  </span>
                )}
                {journey?.electric && (
                  <span className="rounded-sm border border-foreground px-2 py-0.5 text-[10px] font-bold uppercase">
                    Electric
                  </span>
                )}
                {(journey?.lowFloor || selected.wheelchairAccessible) && (
                  <span className="inline-flex items-center gap-1 rounded-sm border border-foreground px-2 py-0.5 text-[10px] font-bold uppercase">
                    <Accessibility className="h-3 w-3" /> Low-floor / Ramp
                  </span>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                Live crowding / seating occupancy:{" "}
                <span className="font-semibold text-foreground">
                  {journey?.occupancyStatus ??
                    `Not published by ${activeCity?.operator ?? "operator"}`}
                </span>
              </p>
            </div>

            {/* Real-time Route Stops & Journey Progress Bar */}
            <BusJourneyProgress
              journey={journey}
              isLoading={journeyQuery.isLoading}
              onFocusStop={handleFocusStop}
            />

            {(() => {
              const norm = (v: string | undefined | null) =>
                (v ?? "").trim().toLowerCase().replace(/\s+/g, "");
              const resolved = journey?.available
                ? journey.resolvedRoute?.trim()
                : undefined;
              const feedHasResolved = Boolean(
                resolved &&
                  (routesQuery.data ?? []).some(
                    (r) => norm(r.route) === norm(resolved),
                  ),
              );
              const targetRoute = (
                feedHasResolved ? resolved : selected.route
              )?.trim();
              const displayRoute = resolved || targetRoute;
              const isRealRoute =
                Boolean(targetRoute) &&
                norm(targetRoute) !== "bus" &&
                norm(targetRoute) !== norm(selected.vehicleLabel);
              const alreadyTrackingRoute =
                !activePlan &&
                !selectedStop &&
                !status &&
                Boolean(routeFilter) &&
                (norm(routeFilter) === norm(targetRoute) ||
                  (Boolean(resolved) && norm(routeFilter) === norm(resolved)));

              if (!isRealRoute || !targetRoute || alreadyTrackingRoute) {
                return null;
              }

              return (
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActivePlan(null);
                      setSelectedOptionIndex(0);
                      setSelectedStop(null);
                      setStatus(undefined);
                      setSearchOpen(false);
                      setFiltersOpen(false);
                      setSearchText(displayRoute || targetRoute);
                      autoFitRouteKeyRef.current = null;
                      updateUrl(cityId, targetRoute, false);
                    }}
                    className="flex h-10 flex-1 items-center justify-center rounded-md bg-foreground text-[13px] font-bold text-background transition-opacity hover:opacity-90"
                    data-testid="button-filter-this-route"
                  >
                    Track all Route {displayRoute} public buses
                  </button>
                </div>
              );
            })()}

            <p className="mt-3 text-[11px] text-muted-foreground">
              Live stops and route progress via Reclaim City GTFS. No user
              tracking or PII.
            </p>
          </div>
        </MobileBottomSheet>
        );
      })()}
    </div>
  );
}
