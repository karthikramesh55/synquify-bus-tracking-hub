import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  useListLiveCities,
  getListLiveCitiesQueryKey,
  useListLiveRoutes,
  getListLiveRoutesQueryKey,
  useSearchLiveStops,
  getSearchLiveStopsQueryKey,
  useGetLiveStopBuses,
  getGetLiveStopBusesQueryKey,
} from "@workspace/api-client-react";
import type { LiveStopMatch } from "@workspace/api-client-react";
import { ArrowUpRight, Search, MapPin, Bus, X, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatSecondsAgo } from "@/lib/transit";
import { ServiceHoursBanner } from "@/components/service-hours-banner";
import { FeedOutageBanner } from "@/components/feed-outage-banner";
import { useCityServiceStatus } from "@/lib/service-hours";

export default function RoutesPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  const rawCityParam = (searchParams.get("city") ?? "chennai").toLowerCase().trim();
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [selectedStop, setSelectedStop] = useState<LiveStopMatch | null>(null);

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

  const setCityId = (nextCity: string) => {
    navigate(`/routes?city=${encodeURIComponent(nextCity)}`);
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);

  // Clear stop selection when switching city
  useEffect(() => {
    setSelectedStop(null);
    setQ("");
    setDebouncedQ("");
  }, [cityId]);

  const cityReady = Boolean(citiesQuery.data && citiesQuery.data.length > 0);

  const routesQuery = useListLiveRoutes(
    { city: cityId },
    {
      query: {
        queryKey: getListLiveRoutesQueryKey({ city: cityId }),
        enabled: cityReady,
        refetchInterval: 20_000,
      },
    },
  );

  const stopsQuery = useSearchLiveStops(
    { city: cityId, q: debouncedQ },
    {
      query: {
        queryKey: getSearchLiveStopsQueryKey({ city: cityId, q: debouncedQ }),
        enabled: debouncedQ.length >= 2 && !selectedStop,
      },
    },
  );

  const stopBusesQuery = useGetLiveStopBuses(
    { city: cityId, stop: selectedStop?.id ?? "" },
    {
      query: {
        queryKey: getGetLiveStopBusesQueryKey({
          city: cityId,
          stop: selectedStop?.id ?? "",
        }),
        enabled: Boolean(selectedStop),
        refetchInterval: 15_000,
      },
    },
  );

  const activeCity = citiesQuery.data?.find((c) => c.id === cityId);
  const serviceStatus = useCityServiceStatus(cityId);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const compactS = s.replace(/\s+/g, "");
    return (routesQuery.data ?? []).filter((r) => {
      if (!s) return true;
      const rt = r.route.toLowerCase();
      return rt.includes(s) || rt.replace(/\s+/g, "").includes(compactS);
    });
  }, [routesQuery.data, q]);

  const totals = useMemo(() => {
    const rows = routesQuery.data ?? [];
    let activeBuses = 0;
    let movingBuses = 0;
    let stoppedBuses = 0;
    for (const r of rows) {
      activeBuses += r.activeBuses;
      movingBuses += r.movingBuses;
      stoppedBuses += r.stoppedBuses;
    }
    return {
      routes: rows.length,
      activeBuses,
      movingBuses,
      stoppedBuses,
    };
  }, [routesQuery.data]);

  const matchingStops = stopsQuery.data ?? [];
  const stopData = stopBusesQuery.data;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-6 md:py-12">
      <div className="rise">
        <div className="text-[11px] font-semibold uppercase tracking-[.14em] text-muted-foreground">
          Open GTFS-RT live feeds
        </div>
        <h1 className="mt-1 text-4xl font-extrabold tracking-[-0.045em] md:text-6xl">
          Live Routes
        </h1>
      </div>

      {/* Open-feed city selector */}
      <div className="mt-6 flex flex-wrap gap-2">
        {(citiesQuery.data ?? []).map((c) => (
          <button
            key={c.id}
            onClick={() => setCityId(c.id)}
            data-testid={`city-tab-${c.id}`}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
              cityId === c.id
                ? "border-foreground bg-foreground text-background"
                : "border-foreground/20 hover:border-foreground",
            )}
          >
            {c.name} <span className="opacity-60">· {c.operator}</span>
          </button>
        ))}
      </div>

      <FeedOutageBanner cityId={cityId} className="mt-5" />

      {/* Day-of-week after-hours bus service notice */}
      {serviceStatus && !serviceStatus.isRunning && (
        <ServiceHoursBanner
          status={serviceStatus}
          variant="inline"
          testId="routes-service-stopped-banner"
          className="mt-5"
        />
      )}

      <div className="mt-6 grid grid-cols-2 border-l border-t border-foreground md:grid-cols-4">
        {[
          ["Active routes shown", totals.routes],
          ["Public buses on top routes", totals.activeBuses],
          ["Moving", totals.movingBuses],
          ["Stopped", totals.stoppedBuses],
        ].map(([k, v], i) => (
          <div
            key={k as string}
            className="rise border-b border-r border-foreground p-4"
            style={{ animationDelay: `${i * 50}ms` }}
          >
            <div className="text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
              {k}
            </div>
            {routesQuery.isLoading ? (
              <div className="mt-2 h-8 w-16 animate-pulse bg-muted" />
            ) : (
              <div
                className="mt-1 font-mono text-3xl font-medium tnum tracking-tight"
                data-testid={`metric-${i}`}
              >
                {v}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Combined Route & Stop Search */}
      <div className="relative mt-8">
        <Search className="pointer-events-none absolute left-0 top-1/2 h-5 w-5 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (selectedStop) setSelectedStop(null);
          }}
          placeholder={`Search ${activeCity?.name ?? "city"} route number or public bus stop`}
          className="h-12 w-full border-b-2 border-foreground bg-transparent pl-8 pr-9 text-lg font-medium outline-none placeholder:text-muted-foreground/60"
          data-testid="input-search-routes"
        />
        {(q || selectedStop) && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              setDebouncedQ("");
              setSelectedStop(null);
            }}
            className="absolute right-0 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full hover:bg-foreground hover:text-background"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Matching Stops selector when typing a stop name */}
      {!selectedStop && debouncedQ.length >= 2 && (stopsQuery.isLoading || matchingStops.length > 0) && (
        <div
          className="mt-4 rounded-md border border-foreground/20 bg-foreground/[0.02] p-3"
          data-testid="routes-matching-stops"
        >
          <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
            Matching public bus stops in {activeCity?.name}
          </div>
          {stopsQuery.isLoading ? (
            <div className="mt-2 text-[13px] text-muted-foreground">
              Searching stops…
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {matchingStops.map((st) => (
                <button
                  key={`${st.id}-${st.name}`}
                  type="button"
                  onClick={() => {
                    setSelectedStop(st);
                    setQ(st.name);
                  }}
                  data-testid={`routes-stop-chip-${st.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-foreground bg-background px-3 py-1.5 text-[12px] font-semibold transition-colors hover:bg-foreground hover:text-background"
                >
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  <span>{st.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Selected Stop Serving Routes & Live Buses */}
      {selectedStop && (
        <div
          className="mt-6 rounded-md border-2 border-foreground bg-background p-5"
          data-testid="routes-stop-results"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-foreground/15 pb-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 text-foreground" />
                Stop serving routes &amp; live public buses
              </div>
              <h2 className="mt-1 text-2xl font-extrabold tracking-[-0.03em]">
                {stopData?.stop.name ?? selectedStop.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedStop(null);
                setQ("");
                setDebouncedQ("");
              }}
              className="inline-flex items-center gap-1 rounded-full border border-foreground px-3 py-1 text-[12px] font-semibold hover:bg-foreground hover:text-background"
            >
              <X className="h-3.5 w-3.5" /> Clear stop
            </button>
          </div>

          {stopBusesQuery.isLoading ? (
            <div className="py-8 text-[13px] text-muted-foreground">
              Loading live public buses and routes serving {selectedStop.name}…
            </div>
          ) : !stopData || (stopData.routes.length === 0 && stopData.buses.length === 0) ? (
            <div className="py-6 text-[13px] text-muted-foreground">
              No live public buses are currently approaching {selectedStop.name} right now.
            </div>
          ) : (
            <div className="mt-5 grid gap-6 md:grid-cols-2">
              {/* Routes serving this stop */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                  Routes through this stop ({stopData.routes.length})
                </div>
                <ul className="mt-2 divide-y divide-foreground/10">
                  {stopData.routes.map((rt) => (
                    <li key={`${rt.route}-${rt.towards}`}>
                      <Link
                        href={`/?city=${encodeURIComponent(cityId)}&route=${encodeURIComponent(rt.route)}`}
                        className="group flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-foreground hover:px-2 hover:text-background"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[15px] font-bold">
                            Route {rt.route}
                          </div>
                          <div className="truncate text-[12px] opacity-70">
                            Towards {rt.towards}
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[12px] tnum">
                          <div className="font-bold">
                            {rt.nextEtaMin != null
                              ? rt.nextEtaMin === 0
                                ? "Arriving"
                                : `in ${rt.nextEtaMin}m`
                              : "Live"}
                          </div>
                          <div className="text-[10px] opacity-65">
                            {rt.liveBusesCount} live
                          </div>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Specific live buses serving this stop */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
                  Live public buses serving this stop ({stopData.buses.length})
                </div>
                <ul className="mt-2 divide-y divide-foreground/10">
                  {stopData.buses.slice(0, 15).map((b) => {
                    const busHrefParams = new URLSearchParams({
                      city: cityId,
                      route: b.route,
                      bus: b.vehicleLabel,
                    });
                    if (b.lat != null && b.lng != null) {
                      busHrefParams.set("lat", String(b.lat));
                      busHrefParams.set("lng", String(b.lng));
                    }
                    return (
                    <li key={`${b.id}-${b.route}`}>
                      <Link
                        href={`/?${busHrefParams.toString()}`}
                        data-testid={`link-stop-bus-${b.vehicleLabel}`}
                        className="group flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-foreground hover:px-2 hover:text-background"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Bus className="h-4 w-4 shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[13px] font-bold">
                              <span className="font-mono">{b.route}</span>
                              <span className="font-normal opacity-70">
                                · {b.vehicleLabel}
                              </span>
                              {b.ac && (
                                <span className="rounded border border-current px-1 text-[9px] font-bold uppercase">
                                  AC
                                </span>
                              )}
                              {b.electric && (
                                <span className="rounded border border-current px-1 text-[9px] font-bold uppercase">
                                  EV
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] opacity-70">
                              → {b.towards}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[12px] font-bold tnum">
                          <Clock className="h-3 w-3 opacity-60" />
                          {b.inMin != null
                            ? b.inMin === 0
                              ? "Now"
                              : `${b.inMin}m`
                            : "Live"}
                        </span>
                      </Link>
                    </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {routesQuery.isError && (
        <div className="mt-6 flex items-center gap-3 border border-foreground p-4 text-sm">
          Our live data source isn't responding for {activeCity?.name} right now.{" "}
          <button
            onClick={() => routesQuery.refetch()}
            className="font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      {!selectedStop && routesQuery.isLoading && (
        <p className="mt-4 text-[13px] text-muted-foreground" role="status">
          Fetching live routes. The data source can be slow, so this may take up to a minute.
        </p>
      )}

      {!selectedStop && (
        <div className="mt-4">
          {!routesQuery.isLoading && list.length > 0 && (
            <div
              className="flex items-center gap-4 border-b border-foreground pb-2 text-[11px] font-bold uppercase tracking-[.12em] text-foreground md:px-3"
              data-testid="routes-column-headers"
            >
              <span className="min-w-20 shrink-0">Route</span>
              <span className="min-w-0 flex-1">Status</span>
              <span className="text-right">Public buses</span>
              <span className="w-5 shrink-0" aria-hidden="true" />
            </div>
          )}
          {!routesQuery.isLoading && !routesQuery.isError && list.length === 0 && (
            <div
              className="mt-6 rounded-md border border-foreground/15 bg-foreground/[0.02] p-6 text-center"
              data-testid="routes-empty-state"
            >
              <div className="text-[14px] font-bold">
                {q.trim()
                  ? `No routes matching "${q.trim()}" in ${activeCity?.name ?? "this city"}`
                  : serviceStatus && !serviceStatus.isRunning
                    ? `${serviceStatus.cityName} (${serviceStatus.operator}) public buses have usually stopped by this hour`
                    : `No active routes currently reported for ${activeCity?.name ?? "this city"}`}
              </div>
              {!q.trim() && serviceStatus && !serviceStatus.isRunning && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  Usually ends around {serviceStatus.stoppedAtLabel} IST · Usually restarts{" "}
                  <span className="font-semibold text-foreground">{serviceStatus.nextStartSummary}</span>
                </p>
              )}
              {q.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    setDebouncedQ("");
                    setSelectedStop(null);
                  }}
                  className="mt-3 inline-flex h-8 items-center rounded-full border border-foreground px-3.5 text-[12px] font-semibold hover:bg-foreground hover:text-background"
                >
                  Clear search
                </button>
              )}
            </div>
          )}
          <ul>
          {routesQuery.isLoading &&
            Array.from({ length: 8 }).map((_, i) => (
              <li key={i} className="my-3 h-14 animate-pulse bg-muted" />
            ))}
          {list.map((r, i) => (
            <li
              key={r.route}
              className="rise"
              style={{ animationDelay: `${Math.min(i, 12) * 20}ms` }}
            >
              <Link
                href={`/?city=${encodeURIComponent(cityId)}&route=${encodeURIComponent(r.route)}`}
                data-testid={`link-route-${r.route}`}
                className="group flex items-center gap-4 border-b border-foreground/10 py-3.5 transition-colors hover:bg-foreground hover:text-background md:px-3"
              >
                <span className="min-w-20 shrink-0 font-mono text-xl font-semibold tracking-tight">
                  {r.route}
                </span>
                <span className="min-w-0 flex-1 text-[13px] opacity-70">
                  {r.movingBuses} moving · {r.stoppedBuses} stopped · freshest ping{" "}
                  {formatSecondsAgo(r.freshestSecondsAgo)}
                </span>
                <span className="text-right">
                  <span className="flex items-center justify-end gap-1.5 font-mono text-lg tnum">
                    <span className="h-1.5 w-1.5 rounded-full bg-current live-dot" />
                    {r.activeBuses}
                  </span>
                  <span className="block text-[10px] uppercase tracking-[.1em] opacity-60">
                    live
                  </span>
                </span>
                <ArrowUpRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Link>
            </li>
          ))}
          </ul>
        </div>
      )}
    </div>
  );
}
