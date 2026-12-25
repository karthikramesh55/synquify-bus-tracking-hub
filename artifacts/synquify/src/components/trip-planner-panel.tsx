import { useEffect, useMemo, useRef, useState } from "react";
import {
  useSearchLiveStops,
  getSearchLiveStopsQueryKey,
  usePlanLiveTrip,
  getPlanLiveTripQueryKey,
} from "@workspace/api-client-react";
import type {
  LiveStopMatch,
  TripPlanLeg,
  TripPlanResponse,
} from "@workspace/api-client-react";
import {
  ArrowDownUp,
  ArrowRight,
  Bus,
  Clock,
  Footprints,
  MapPin,
  Navigation,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  MobileBottomSheet,
  type MobileSheetSnap,
} from "@/components/mobile-bottom-sheet";
import { ServiceHoursBanner } from "@/components/service-hours-banner";
import { FeedOutageBanner } from "@/components/feed-outage-banner";
import {
  useCityServiceStatus,
  getCityServiceStatusForTime,
} from "@/lib/service-hours";

export type TripOptimizeMode = "fastest" | "fewest_transfers";

export interface TripPlannerDraft {
  fromInput: string;
  toInput: string;
  departureTime: string;
  optimizeBy: TripOptimizeMode;
  submitted: { from: string; to: string; time?: string } | null;
}

interface TripPlannerPanelProps {
  cityId: string;
  cityName: string;
  draft: TripPlannerDraft;
  onDraftChange: (updater: (prev: TripPlannerDraft) => TripPlannerDraft) => void;
  selectedOptionIndex: number;
  onSelectOptionIndex: (index: number) => void;
  onPlanResolved?: (plan: TripPlanResponse | null) => void;
  onTrackLiveBus: (leg: TripPlanLeg, optionIndex: number) => void;
  onFilterRoute: (route: string) => void;
  onClose: () => void;
  mobileSnap: MobileSheetSnap;
  onMobileSnapChange: (snap: MobileSheetSnap) => void;
}

function formatDurationFriendly(totalMin: number): string {
  const m = Math.max(0, Math.round(totalMin));
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

function formatTime12h(hhmm: string | undefined | null): string {
  if (!hhmm) return "";
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return hhmm;
  const h24 = Number(match[1]);
  const min = match[2];
  if (!Number.isFinite(h24)) return hhmm;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${period}`;
}

export function TripPlannerPanel({
  cityId,
  cityName,
  draft,
  onDraftChange,
  selectedOptionIndex,
  onSelectOptionIndex,
  onPlanResolved,
  onTrackLiveBus,
  onFilterRoute,
  onClose,
  mobileSnap,
  onMobileSnapChange,
}: TripPlannerPanelProps) {
  const sourceInputRef = useRef<HTMLInputElement>(null);
  const { fromInput, toInput, departureTime, optimizeBy, submitted } = draft;
  const setFromInput = (v: string) =>
    onDraftChange((prev) => ({ ...prev, fromInput: v }));
  const setToInput = (v: string) =>
    onDraftChange((prev) => ({ ...prev, toInput: v }));
  const setDepartureTime = (v: string) =>
    onDraftChange((prev) => ({ ...prev, departureTime: v }));
  const setOptimizeBy = (v: TripOptimizeMode) => {
    onDraftChange((prev) => ({ ...prev, optimizeBy: v }));
    onSelectOptionIndex(0);
  };
  const setSubmitted = (
    v: { from: string; to: string; time?: string } | null,
  ) => onDraftChange((prev) => ({ ...prev, submitted: v }));

  const [debouncedFrom, setDebouncedFrom] = useState(fromInput.trim());
  const [debouncedTo, setDebouncedTo] = useState(toInput.trim());
  const [activeField, setActiveField] = useState<"from" | "to" | null>(null);
  const [noLiveAlertKey, setNoLiveAlertKey] = useState<string | null>(null);
  const noLiveNoteRefs = useRef<Record<string, HTMLParagraphElement | null>>({});

  // Smoothly focus the source stop input on desktop only when starting fresh
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) return;
    if (fromInput || submitted) return;
    const t = setTimeout(() => sourceInputRef.current?.focus(), 120);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedFrom(fromInput.trim()), 180);
    return () => clearTimeout(t);
  }, [fromInput]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedTo(toInput.trim()), 180);
    return () => clearTimeout(t);
  }, [toInput]);

  const fromSuggestions = useSearchLiveStops(
    { city: cityId, q: debouncedFrom },
    {
      query: {
        queryKey: getSearchLiveStopsQueryKey({ city: cityId, q: debouncedFrom }),
        enabled: activeField === "from" && debouncedFrom.length >= 2,
      },
    },
  );

  const toSuggestions = useSearchLiveStops(
    { city: cityId, q: debouncedTo },
    {
      query: {
        queryKey: getSearchLiveStopsQueryKey({ city: cityId, q: debouncedTo }),
        enabled: activeField === "to" && debouncedTo.length >= 2,
      },
    },
  );

  const planParams = {
    city: cityId,
    from: submitted?.from ?? "",
    to: submitted?.to ?? "",
    ...(submitted?.time ? { time: submitted.time } : {}),
  };

  const planQuery = usePlanLiveTrip(planParams, {
    query: {
      queryKey: getPlanLiveTripQueryKey(planParams),
      enabled: Boolean(submitted?.from && submitted?.to),
      refetchInterval: 20_000,
    },
  });

  const liveServiceStatus = useCityServiceStatus(cityId);
  const effectiveServiceStatus = departureTime
    ? getCityServiceStatusForTime(cityId, departureTime)
    : liveServiceStatus;

  const sortedPlan = useMemo<TripPlanResponse | undefined>(() => {
    const raw = planQuery.data;
    if (!raw || !Array.isArray(raw.options)) return raw;

    // Exclude any transfer option where any bus leg has no live GPS bus right now
    const eligibleOptions = raw.options.filter((opt) => {
      const busLegs = opt.legs.filter((l) => l.kind === "bus");
      const isTransfer = opt.changes > 0 || busLegs.length > 1;
      if (!isTransfer) return true;
      return busLegs.every((l) => Boolean(l.liveVehicleLabel && l.liveBusId));
    });

    const options = [...eligibleOptions].sort((a, b) => {
      if (optimizeBy === "fewest_transfers") {
        if (a.changes !== b.changes) return a.changes - b.changes;
        if (a.totalMin !== b.totalMin) return a.totalMin - b.totalMin;
        return a.walkMin - b.walkMin;
      }
      if (a.totalMin !== b.totalMin) return a.totalMin - b.totalMin;
      if (a.changes !== b.changes) return a.changes - b.changes;
      return a.walkMin - b.walkMin;
    });
    return { ...raw, options };
  }, [planQuery.data, optimizeBy]);

  useEffect(() => {
    if (sortedPlan) {
      onPlanResolved?.(sortedPlan);
    }
  }, [sortedPlan]);

  const applyDepartureTime = (next24h: string) => {
    setDepartureTime(next24h);
    if (fromInput.trim() && toInput.trim() && submitted) {
      setSubmitted({
        from: fromInput.trim(),
        to: toInput.trim(),
        time: next24h || undefined,
      });
    }
  };

  const getIstNowPlus = (addMinutes: number): string => {
    const d = new Date(Date.now() + addMinutes * 60_000);
    const istMs = d.getTime() + 5.5 * 3600_000;
    const ist = new Date(istMs);
    const roundedMin = Math.round(ist.getUTCMinutes() / 15) * 15;
    const totalMin = ist.getUTCHours() * 60 + roundedMin;
    const hh = Math.floor((totalMin % 1440) / 60);
    const mm = totalMin % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  };

  const parse24hParts = (hhmm: string) => {
    const [hRaw, mRaw] = (hhmm || "08:00").split(":").map(Number);
    const h24 = Number.isFinite(hRaw) ? hRaw : 8;
    const min = Number.isFinite(mRaw) ? Math.floor(mRaw / 15) * 15 : 0;
    const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
    const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return { hour12, min, period };
  };

  const to24hString = (hour12: number, min: number, period: "AM" | "PM") => {
    let h24 = hour12 % 12;
    if (period === "PM") h24 += 12;
    return `${String(h24).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  };

  const formatFriendly12h = (hhmm: string) => {
    const { hour12, min, period } = parse24hParts(hhmm);
    return `${hour12}:${String(min).padStart(2, "0")} ${period}`;
  };

  const isSameStop =
    fromInput.trim().length > 0 &&
    fromInput.trim().toLowerCase() === toInput.trim().toLowerCase();

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const f = fromInput.trim();
    const t = toInput.trim();
    if (!f || !t || f.toLowerCase() === t.toLowerCase()) return;
    setActiveField(null);
    setSubmitted({ from: f, to: t, time: departureTime || undefined });
  };

  const handleSwap = () => {
    const nextFrom = toInput;
    const nextTo = fromInput;
    setFromInput(nextFrom);
    setToInput(nextTo);
    if (nextFrom.trim() && nextTo.trim()) {
      setSubmitted({
        from: nextFrom.trim(),
        to: nextTo.trim(),
        time: departureTime || undefined,
      });
    }
  };

  const pickSuggestion = (field: "from" | "to", stop: LiveStopMatch) => {
    if (field === "from") {
      setFromInput(stop.name);
      setActiveField(toInput.trim() ? null : "to");
    } else {
      setToInput(stop.name);
      setActiveField(null);
      if (fromInput.trim()) {
        setSubmitted({
          from: fromInput.trim(),
          to: stop.name,
          time: departureTime || undefined,
        });
      }
    }
  };

  const plan = sortedPlan;
  const activeOption = plan?.options?.[selectedOptionIndex] ?? plan?.options?.[0];

  const mobileHeader = (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
        <Navigation className="h-3 w-3 shrink-0 text-green-600" />
        <span className="truncate">{cityName} · Optimal public bus route</span>
      </div>
      <div className="mt-0.5 truncate text-[13px] font-extrabold tracking-[-0.02em] text-foreground">
        {submitted?.from && submitted?.to
          ? `${submitted.from} → ${submitted.to}`
          : "Find your optimal public bus route"}
        {activeOption ? (
          <span className="ml-1.5 font-mono text-[11px] font-bold text-green-700">
            · {activeOption.totalMin}m
          </span>
        ) : null}
      </div>
    </div>
  );

  return (
    <MobileBottomSheet
      snap={mobileSnap}
      onSnapChange={onMobileSnapChange}
      mobileHeader={mobileHeader}
      desktopWidthClass="md:w-[410px]"
      testId="panel-trip-planner"
      onClose={onClose}
      className="sq-panel-slide"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-foreground bg-background text-[13px] font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
          data-testid="button-close-planner"
        >
          <X className="h-4 w-4" /> Close
        </button>
      }
    >
      <div className="rise p-4 md:p-5">
        <div className="hidden md:block">
          <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground">
            {cityName} · Fastest Public Bus Route
          </div>
          <h2 className="mt-1 text-xl font-extrabold tracking-[-0.03em]">
            Find your optimal public bus route
          </h2>
        </div>

        <FeedOutageBanner cityId={cityId} className="mb-3 md:mt-3" />

        {effectiveServiceStatus && !effectiveServiceStatus.isRunning && (
          <ServiceHoursBanner
            status={effectiveServiceStatus}
            scheduledTimeLabel={departureTime ? formatFriendly12h(departureTime) : undefined}
            variant="inline"
            testId="planner-service-stopped-banner"
            className="mb-3 md:mt-3"
          />
        )}

        <form onSubmit={handleSubmit} className="space-y-2.5 md:mt-4">
          {/* Source Bus Stop */}
          <div className="relative">
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
              Source public bus stop
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-green-600" />
              <input
                ref={sourceInputRef}
                type="text"
                value={fromInput}
                onFocus={() => setActiveField("from")}
                onChange={(e) => {
                  setFromInput(e.target.value);
                  setActiveField("from");
                }}
                placeholder="Source public bus stop"
                className="h-10 w-full rounded-md border border-foreground/25 bg-background pl-8 pr-8 text-[13px] font-medium outline-none focus:border-foreground"
                data-testid="input-source-stop"
              />
              {fromInput && (
                <button
                  type="button"
                  onClick={() => {
                    setFromInput("");
                    setSubmitted(null);
                    onPlanResolved?.(null);
                  }}
                  className="absolute right-2 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full hover:bg-foreground hover:text-background"
                  aria-label="Clear source stop"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {activeField === "from" &&
              debouncedFrom.length >= 2 &&
              (fromSuggestions.data?.length ?? 0) > 0 && (
                <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-md border border-foreground bg-background p-1 shadow-lg">
                  {(fromSuggestions.data ?? []).slice(0, 6).map((st) => (
                    <button
                      key={`${st.id}-${st.name}`}
                      type="button"
                      onClick={() => pickSuggestion("from", st)}
                      className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] font-medium hover:bg-foreground hover:text-background"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{st.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
          </div>

          {/* Swap row */}
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleSwap}
              className="inline-flex items-center gap-1 rounded-full border border-foreground/20 px-2.5 py-1 text-[11px] font-semibold hover:border-foreground"
              data-testid="button-swap-stops"
            >
              <ArrowDownUp className="h-3 w-3" /> Swap
            </button>
          </div>

          {/* Destination Bus Stop */}
          <div className="relative">
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
              Destination public bus stop
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-foreground" />
              <input
                type="text"
                value={toInput}
                onFocus={() => setActiveField("to")}
                onChange={(e) => {
                  setToInput(e.target.value);
                  setActiveField("to");
                }}
                placeholder="Destination public bus stop"
                className="h-10 w-full rounded-md border border-foreground/25 bg-background pl-8 pr-8 text-[13px] font-medium outline-none focus:border-foreground"
                data-testid="input-destination-stop"
              />
              {toInput && (
                <button
                  type="button"
                  onClick={() => {
                    setToInput("");
                    setSubmitted(null);
                    onPlanResolved?.(null);
                  }}
                  className="absolute right-2 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full hover:bg-foreground hover:text-background"
                  aria-label="Clear destination stop"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {activeField === "to" &&
              debouncedTo.length >= 2 &&
              (toSuggestions.data?.length ?? 0) > 0 && (
                <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-md border border-foreground bg-background p-1 shadow-lg">
                  {(toSuggestions.data ?? []).slice(0, 6).map((st) => (
                    <button
                      key={`${st.id}-${st.name}`}
                      type="button"
                      onClick={() => pickSuggestion("to", st)}
                      className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] font-medium hover:bg-foreground hover:text-background"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{st.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
          </div>

          {/* Intuitive Departure Time Selector */}
          <div className="rounded-lg border border-foreground/15 bg-foreground/[0.02] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                When are you leaving?
              </span>
              <div
                className="inline-flex rounded-full border border-foreground/20 bg-background p-0.5"
                role="group"
                aria-label="Departure timing mode"
              >
                <button
                  type="button"
                  onClick={() => applyDepartureTime("")}
                  data-testid="button-depart-now"
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    !departureTime
                      ? "bg-foreground text-background"
                      : "text-foreground/70 hover:text-foreground",
                  )}
                >
                  Leave now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!departureTime) {
                      applyDepartureTime(getIstNowPlus(30));
                    }
                  }}
                  data-testid="button-depart-later"
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    departureTime
                      ? "bg-foreground text-background"
                      : "text-foreground/70 hover:text-foreground",
                  )}
                >
                  Pick a time
                </button>
              </div>
            </div>

            {!departureTime ? (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Using live public buses departing right now. Tap <span className="font-semibold text-foreground">Pick a time</span> to plan ahead.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2" data-testid="departure-time-controls">
                {/* 1-tap quick time presets */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: "In 30 min", value: getIstNowPlus(30) },
                    { label: "8:00 AM", value: "08:00" },
                    { label: "12:00 PM", value: "12:00" },
                    { label: "5:30 PM", value: "17:30" },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyDepartureTime(preset.value)}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
                        departureTime === preset.value
                          ? "border-foreground bg-foreground text-background"
                          : "border-foreground/20 bg-background text-foreground/80 hover:border-foreground",
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Simple Hour / Minute / AM-PM dropdowns */}
                {(() => {
                  const { hour12, min, period } = parse24hParts(departureTime);
                  return (
                    <div className="grid grid-cols-3 gap-1.5">
                      <select
                        value={hour12}
                        onChange={(e) =>
                          applyDepartureTime(to24hString(Number(e.target.value), min, period))
                        }
                        aria-label="Departure hour"
                        data-testid="select-departure-hour"
                        className="h-9 rounded-md border border-foreground/25 bg-background px-2 text-[13px] font-semibold outline-none focus:border-foreground tnum"
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>

                      <select
                        value={min}
                        onChange={(e) =>
                          applyDepartureTime(to24hString(hour12, Number(e.target.value), period))
                        }
                        aria-label="Departure minute"
                        data-testid="select-departure-minute"
                        className="h-9 rounded-md border border-foreground/25 bg-background px-2 text-[13px] font-semibold outline-none focus:border-foreground tnum"
                      >
                        {[0, 15, 30, 45].map((m) => (
                          <option key={m} value={m}>
                            :{String(m).padStart(2, "0")}
                          </option>
                        ))}
                      </select>

                      <div className="grid grid-cols-2 overflow-hidden rounded-md border border-foreground/25 bg-background">
                        {(["AM", "PM"] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => applyDepartureTime(to24hString(hour12, min, p))}
                            data-testid={`button-departure-${p.toLowerCase()}`}
                            className={cn(
                              "h-9 text-[12px] font-bold transition-colors",
                              period === p
                                ? "bg-foreground text-background"
                                : "text-foreground/70 hover:bg-foreground/5",
                            )}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <p className="text-[11px] text-muted-foreground">
                  Showing public buses departing around{" "}
                  <span className="font-semibold text-foreground">
                    {formatFriendly12h(departureTime)} IST
                  </span>
                </p>
              </div>
            )}
          </div>

          {/* Route Optimization Preference */}
          <div className="rounded-lg border border-foreground/15 bg-foreground/[0.02] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-foreground">
                Optimize route for
              </span>
              <div
                className="inline-flex rounded-full border border-foreground/20 bg-background p-0.5"
                role="group"
                aria-label="Route optimization preference"
              >
                <button
                  type="button"
                  onClick={() => setOptimizeBy("fastest")}
                  data-testid="button-optimize-fastest"
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    optimizeBy === "fastest"
                      ? "bg-foreground text-background"
                      : "text-foreground/70 hover:text-foreground",
                  )}
                >
                  Least time
                </button>
                <button
                  type="button"
                  onClick={() => setOptimizeBy("fewest_transfers")}
                  data-testid="button-optimize-fewest-transfers"
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors",
                    optimizeBy === "fewest_transfers"
                      ? "bg-foreground text-background"
                      : "text-foreground/70 hover:text-foreground",
                  )}
                >
                  Fewest transfers
                </button>
              </div>
            </div>
          </div>

          {isSameStop && (
            <p className="text-[11px] font-medium text-foreground/75" data-testid="trip-same-stop-warning">
              Source and destination public bus stops must be different.
            </p>
          )}

          <button
            type="submit"
            disabled={!fromInput.trim() || !toInput.trim() || isSameStop || planQuery.isFetching}
            className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-foreground text-[13px] font-bold text-background transition-opacity hover:opacity-90 disabled:opacity-30"
            data-testid="button-find-fastest-route"
          >
            <Navigation className="h-3.5 w-3.5" />
            {planQuery.isFetching ? "Finding optimal routes…" : "Find optimal routes"}
          </button>
        </form>

        {/* Fastest Route Results */}
        {submitted && (
          <div className="mt-5 border-t border-foreground/15 pt-4" data-testid="trip-plan-results">
            {planQuery.isLoading ? (
              <div className="space-y-2.5">
                {[0, 1].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-md bg-foreground/5" />
                ))}
              </div>
            ) : plan?.error ? (
              <div className="rounded-md border border-foreground/20 p-3 text-[12px] text-muted-foreground">
                {plan.error}
              </div>
            ) : plan && plan.options.length > 0 ? (
              <div className="space-y-3">
                {plan.fallbackNote && (
                  <div
                    className="flex items-start gap-2 rounded-md border border-foreground/25 bg-foreground/[0.04] px-3 py-2 text-[11px] font-medium leading-snug text-foreground"
                    data-testid="trip-fallback-note"
                  >
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{plan.fallbackNote}</span>
                  </div>
                )}

                {plan.options.map((opt, idx) => {
                  const isActiveOption = idx === selectedOptionIndex;
                  const busLegs = opt.legs.filter((l) => l.kind === "bus" && l.route);
                  return (
                  <div
                    key={`${opt.leave}-${opt.arrive}-${idx}`}
                    data-testid={`trip-option-${idx}`}
                    onClick={() => onSelectOptionIndex(idx)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectOptionIndex(idx);
                      }
                    }}
                    className={cn(
                      "cursor-pointer rounded-xl border p-3.5 transition-colors",
                      isActiveOption
                        ? "border-2 border-green-600 bg-green-600/[0.03]"
                        : "border-foreground/15 bg-background hover:border-foreground/45",
                    )}
                  >
                    {/* Clear, scannable option header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-lg font-extrabold leading-none tracking-[-0.02em] tnum">
                            {formatDurationFriendly(opt.totalMin)}
                          </span>
                          {idx === 0 && (
                            <span className="rounded-full bg-green-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[.06em] text-white">
                              {optimizeBy === "fewest_transfers"
                                ? "Fewest transfers"
                                : "Fastest"}
                            </span>
                          )}
                          <span className="rounded-full border border-foreground/20 bg-background px-2 py-0.5 text-[10px] font-semibold text-foreground/80">
                            {opt.changes === 0
                              ? "Direct public bus"
                              : opt.changes === 1
                                ? "1 public bus change"
                                : `${opt.changes} public bus changes`}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground tnum">
                          <span className="inline-flex items-center gap-1 font-medium text-foreground/80">
                            <Clock className="h-3 w-3 text-muted-foreground" />
                            Leave {formatTime12h(opt.leave)} · Arrive {formatTime12h(opt.arrive)}
                          </span>
                        </div>
                      </div>
                      {isActiveOption && (
                        <span className="shrink-0 rounded-full bg-green-600/12 px-2 py-0.5 text-[10px] font-bold text-green-700">
                          Shown on map
                        </span>
                      )}
                    </div>

                    {/* At-a-glance bus summary chain (e.g. Bus 101E -> Bus 21G) */}
                    {busLegs.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {busLegs.map((bl, bIdx) => (
                          <span
                            key={`${bl.route}-${bIdx}`}
                            className="inline-flex items-center gap-1.5"
                          >
                            {bIdx > 0 && (
                              <ArrowRight className="h-3 w-3 text-muted-foreground" />
                            )}
                            <span className="inline-flex items-center gap-1 rounded-md bg-foreground px-2 py-0.5 font-mono text-[11px] font-bold text-background">
                              <Bus className="h-3 w-3" />
                              Route {bl.route}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Numbered Step-by-Step Rider Instructions */}
                    <ol className="mt-3 space-y-2 border-t border-foreground/10 pt-3">
                      {opt.legs.map((leg, lIdx) => {
                        const stepNum = lIdx + 1;
                        const prevLeg = lIdx > 0 ? opt.legs[lIdx - 1] : undefined;
                        const nextLeg =
                          lIdx + 1 < opt.legs.length ? opt.legs[lIdx + 1] : undefined;
                        const isTransferBus =
                          leg.kind === "bus" &&
                          opt.legs.slice(0, lIdx).some((prev) => prev.kind === "bus");

                        if (leg.kind === "walk") {
                          const walkFrom =
                            prevLeg?.alightStop || plan.from?.name || submitted?.from || "";
                          const walkTo =
                            nextLeg?.boardStop || plan.to?.name || submitted?.to || "";
                          const sameName =
                            walkFrom &&
                            walkTo &&
                            walkFrom.trim().toLowerCase() === walkTo.trim().toLowerCase();

                          return (
                            <li
                              key={lIdx}
                              className="flex items-start gap-2.5 rounded-lg border border-dashed border-foreground/20 bg-foreground/[0.02] px-3 py-2 text-[12px] text-foreground/80"
                            >
                              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-foreground/10 font-mono text-[10px] font-bold text-foreground">
                                {stepNum}
                              </span>
                              <Footprints className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <div className="min-w-0 leading-snug">
                                <div>
                                  Walk <strong>{leg.walkMin ?? 1} min</strong>
                                  {leg.walkMeters ? ` (${leg.walkMeters} m)` : ""}
                                </div>
                                {sameName ? (
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    Cross to{" "}
                                    <span className="font-semibold text-foreground/80">
                                      {walkTo}
                                    </span>{" "}
                                    {nextLeg?.route
                                      ? `public bus stop for Route ${nextLeg.route}`
                                      : "stop"}
                                  </div>
                                ) : walkFrom && walkTo ? (
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    From{" "}
                                    <span className="font-semibold text-foreground/80">
                                      {walkFrom}
                                    </span>{" "}
                                    →{" "}
                                    <span className="font-semibold text-foreground/80">
                                      {walkTo}
                                    </span>
                                  </div>
                                ) : walkTo ? (
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    To{" "}
                                    <span className="font-semibold text-foreground/80">
                                      {walkTo}
                                    </span>
                                  </div>
                                ) : null}
                              </div>
                            </li>
                          );
                        }

                        return (
                          <li
                            key={lIdx}
                            className="rounded-lg border border-foreground/12 bg-background p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-green-600 font-mono text-[10px] font-bold text-white">
                                  {stepNum}
                                </span>
                                <span className="text-[12.5px] font-extrabold text-foreground">
                                  {leg.liveVehicleLabel
                                    ? isTransferBus
                                      ? `Change to Public Bus ${leg.liveVehicleLabel}`
                                      : `Board Public Bus ${leg.liveVehicleLabel}`
                                    : isTransferBus
                                      ? `Change to Route ${leg.route}`
                                      : `Board Route ${leg.route}`}
                                </span>
                              </div>
                              {leg.boardAt && (
                                <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground tnum">
                                  {formatTime12h(leg.boardAt)}
                                </span>
                              )}
                            </div>

                            {leg.boardStop && leg.alightStop && (
                              <div className="mt-2 ml-7 space-y-1 text-[12px] leading-snug">
                                <div className="flex items-baseline gap-1.5">
                                  <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-[.06em] text-green-700">
                                    Get on
                                  </span>
                                  <span className="font-semibold text-foreground">
                                    {leg.boardStop}
                                  </span>
                                </div>
                                <div className="flex items-baseline gap-1.5">
                                  <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-[.06em] text-muted-foreground">
                                    Get off
                                  </span>
                                  <span className="font-semibold text-foreground">
                                    {leg.alightStop}
                                  </span>
                                </div>
                                {(leg.stopsCount != null || (leg.boardAt && leg.arriveAt)) && (
                                  <div className="pt-0.5 text-[11px] text-muted-foreground tnum">
                                    {leg.stopsCount != null
                                      ? `${leg.stopsCount} stop${leg.stopsCount === 1 ? "" : "s"}`
                                      : ""}
                                    {leg.stopsCount != null && leg.arriveAt ? " · " : ""}
                                    {leg.arriveAt
                                      ? `Reach by ${formatTime12h(leg.arriveAt)}`
                                      : ""}
                                  </div>
                                )}
                              </div>
                            )}

                            {leg.otherRoutes.length > 0 && (
                              <div className="mt-1.5 ml-7 text-[11px] text-muted-foreground">
                                You can also take:{" "}
                                <span className="font-semibold text-foreground/80">
                                  {leg.otherRoutes.join(", ")}
                                </span>
                              </div>
                            )}

                            <div className="mt-2.5 ml-7 flex flex-wrap gap-1.5">
                              {leg.liveVehicleLabel && leg.liveBusId ? (
                                <div className="flex flex-col items-start gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onTrackLiveBus(leg, idx);
                                    }}
                                    data-testid={`button-track-plan-bus-${leg.route}`}
                                    className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-[11.5px] font-bold text-white transition-opacity hover:opacity-90"
                                  >
                                    <Bus className="h-3.5 w-3.5" />
                                    Track live public bus (Vehicle {leg.liveVehicleLabel})
                                  </button>
                                  {leg.liveBusesOnRoute > 0 && leg.route && (
                                    <span className="text-[11px] text-muted-foreground tnum">
                                      {leg.liveBusesOnRoute}{" "}
                                      {leg.liveBusesOnRoute === 1 ? "public bus" : "public buses"} currently
                                      running on Route {leg.route}
                                    </span>
                                  )}
                                </div>
                              ) : leg.route ? (() => {
                                const alertKey = `${idx}-${lIdx}`;
                                const isGlowing = noLiveAlertKey === alertKey;
                                return (
                                  <div className="flex flex-col items-start gap-1.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setNoLiveAlertKey(alertKey);
                                        requestAnimationFrame(() => {
                                          const el = noLiveNoteRefs.current[alertKey];
                                          if (el) {
                                            el.focus({ preventScroll: false });
                                            el.scrollIntoView({
                                              behavior: "smooth",
                                              block: "nearest",
                                            });
                                          }
                                        });
                                      }}
                                      className="inline-flex items-center gap-1.5 rounded-md border border-foreground px-3 py-1.5 text-[11.5px] font-semibold hover:bg-foreground hover:text-background"
                                    >
                                      <Bus className="h-3.5 w-3.5" />
                                      Show Route {leg.route} on map
                                    </button>
                                    <p
                                      ref={(el) => {
                                        noLiveNoteRefs.current[alertKey] = el;
                                      }}
                                      tabIndex={-1}
                                      role="status"
                                      aria-live="polite"
                                      className={cn(
                                        "rounded px-1.5 py-0.5 text-[11px] outline-none transition-all duration-300",
                                        isGlowing
                                          ? "bg-red-50 font-bold text-red-600 ring-1 ring-red-400 shadow-[0_0_12px_rgba(220,38,38,0.45)]"
                                          : "text-muted-foreground",
                                      )}
                                    >
                                      No live GPS public bus right now
                                    </p>
                                  </div>
                                );
                              })() : null}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                  );
                })}
              </div>
            ) : plan ? (
              <div className="rounded-md border border-foreground/20 p-3 text-[12px] text-muted-foreground">
                No routes currently have live GPS public buses running on all transfer
                legs. Try another departure time or a nearby stop.
              </div>
            ) : null}
          </div>
        )}
      </div>
    </MobileBottomSheet>
  );
}
