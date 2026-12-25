import { useEffect, useRef } from "react";
import type { BusJourneyResponse, BusJourneyStop } from "@workspace/api-client-react";
import { Check, MapPin, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

interface BusJourneyProgressProps {
  journey: BusJourneyResponse | undefined;
  isLoading: boolean;
  onFocusStop?: (stop: BusJourneyStop) => void;
}

function formatEtaClockIst(etaMin: number): string {
  const targetMs = Date.now() + Math.max(0, etaMin) * 60_000;
  // Convert UTC timestamp to IST (UTC+5:30)
  const ist = new Date(targetMs + 5.5 * 3600_000);
  const h24 = ist.getUTCHours();
  const min = ist.getUTCMinutes();
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(min).padStart(2, "0")} ${period}`;
}

export function BusJourneyProgress({
  journey,
  isLoading,
  onFocusStop,
}: BusJourneyProgressProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeStopRef = useRef<HTMLButtonElement | null>(null);

  // Auto-scroll ONLY the inner stop timeline list so the outer bus header stays visible on mobile & desktop
  useEffect(() => {
    const list = listRef.current;
    const active = activeStopRef.current;
    if (!list || !active) return;
    const targetTop = Math.max(
      0,
      active.offsetTop - list.clientHeight / 2 + active.clientHeight / 2,
    );
    list.scrollTo({ top: targetTop, behavior: "smooth" });
  }, [journey?.vehicleLabel, journey?.currentStopIndex]);

  if (isLoading) {
    return (
      <div className="mt-5 border-t border-foreground/10 pt-4" data-testid="journey-loading">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
          <span>Route stops &amp; progress</span>
          <span>Loading…</span>
        </div>
        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-foreground/10">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-foreground/40" />
        </div>
        <div className="mt-3 space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-7 animate-pulse rounded bg-foreground/5" />
          ))}
        </div>
      </div>
    );
  }

  if (!journey || !journey.available || journey.stops.length === 0) {
    return (
      <div
        className="mt-5 rounded-md border border-foreground/12 bg-foreground/[0.02] p-3 text-[12px] text-muted-foreground"
        data-testid="journey-unavailable"
      >
        Ordered stop schedule is not published for this trip yet. Live GPS position
        continues updating in real time.
      </div>
    );
  }

  return (
    <div className="mt-5 border-t border-foreground/10 pt-4" data-testid="journey-progress-section">
      {/* Header + Live Percentage */}
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[.1em] text-muted-foreground">
          Journey progress
        </span>
        <span className="font-mono text-[13px] font-bold tnum" data-testid="text-journey-percent">
          {journey.progressPercent}%
        </span>
      </div>

      {/* Real-time horizontal progress bar */}
      <div
        className="relative mt-2 h-2 w-full rounded-full bg-foreground/12"
        role="progressbar"
        aria-valuenow={journey.progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        data-testid="journey-progress-bar"
      >
        <div
          className="h-full rounded-full bg-foreground transition-all duration-700 ease-out"
          style={{ width: `${Math.max(3, journey.progressPercent)}%` }}
        />
        <span
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground shadow-sm transition-all duration-700 ease-out"
          style={{ left: `${Math.max(2, Math.min(98, journey.progressPercent))}%` }}
        />
      </div>

      {/* Covered vs Remaining summary */}
      <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground tnum">
        <span className="font-semibold text-foreground" data-testid="text-stops-covered">
          {journey.coveredStops} of {journey.totalStops} stops covered
        </span>
        {journey.etaToDestinationMin != null && (
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {journey.etaToDestinationMin === 0
              ? "At terminus"
              : `~${journey.etaToDestinationMin} min left`}
          </span>
        )}
      </div>

      {/* Origin -> Destination strip */}
      {journey.origin && journey.destination && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded border border-foreground/10 bg-foreground/[0.025] px-2.5 py-1.5 text-[11px]">
          <span className="truncate font-medium">{journey.origin}</span>
          <span className="shrink-0 font-mono text-muted-foreground">→</span>
          <span className="truncate text-right font-semibold">{journey.destination}</span>
        </div>
      )}

      {/* Scrollable vertical stop-by-stop timeline */}
      <div
        ref={listRef}
        className="mt-3 max-h-[260px] overflow-y-auto pr-1 md:max-h-[310px]"
        data-testid="journey-stops-list"
      >
        <ol className="relative space-y-0.5">
          {journey.stops.map((stop, index) => {
            const isLast = index === journey.stops.length - 1;
            const isPassed = stop.status === "passed";
            const isCurrent = stop.status === "current";
            const isNext = stop.status === "next";
            const isActiveAnchor = isCurrent || (!journey.stops.some((s) => s.status === "current") && isNext);

            return (
              <li key={`${stop.id}-${stop.sequence}`} className="relative flex items-stretch gap-2.5">
                {/* Vertical progress rail + stop node */}
                <div className="flex w-5 shrink-0 flex-col items-center">
                  <div
                    className={cn(
                      "z-10 mt-2 grid place-items-center rounded-full transition-all",
                      isPassed && "h-3.5 w-3.5 bg-foreground text-background",
                      isCurrent &&
                        "h-4 w-4 bg-foreground text-background ring-4 ring-foreground/20",
                      isNext &&
                        "h-3.5 w-3.5 border-2 border-foreground bg-background",
                      stop.status === "upcoming" &&
                        "h-2.5 w-2.5 border-[1.5px] border-foreground/40 bg-background",
                    )}
                  >
                    {isPassed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    {isCurrent && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                    {isNext && <span className="h-1.5 w-1.5 rounded-full bg-foreground" />}
                  </div>
                  {!isLast && (
                    <div
                      className={cn(
                        "w-[2px] flex-1",
                        isPassed || isCurrent ? "bg-foreground" : "bg-foreground/15",
                      )}
                    />
                  )}
                </div>

                {/* Stop details button */}
                <button
                  ref={isActiveAnchor ? activeStopRef : undefined}
                  type="button"
                  onClick={() => onFocusStop?.(stop)}
                  data-testid={`journey-stop-${stop.sequence}`}
                  className={cn(
                    "mb-1 flex flex-1 items-center justify-between gap-2 rounded px-2 py-1.5 text-left transition-colors",
                    isCurrent && "bg-foreground text-background",
                    isNext && "border border-foreground bg-foreground/[0.04] text-foreground",
                    isPassed && "text-muted-foreground hover:bg-foreground/5",
                    stop.status === "upcoming" && "text-foreground hover:bg-foreground/5",
                  )}
                >
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block truncate text-[12px] leading-snug",
                        isCurrent || isNext ? "font-bold" : isPassed ? "font-normal" : "font-medium",
                      )}
                    >
                      {stop.name}
                    </span>
                    <span
                      className={cn(
                        "block text-[10px] tnum",
                        isCurrent ? "text-background/75" : "text-muted-foreground",
                      )}
                    >
                      Stop {stop.sequence}
                      {isCurrent && " · Public bus is here"}
                      {isNext && " · Next stop"}
                      {isPassed && " · Covered"}
                    </span>
                  </span>

                  <span className="shrink-0 text-right font-mono tnum">
                    {isPassed ? (
                      <MapPin className="ml-auto h-3 w-3 opacity-35" />
                    ) : isCurrent ? (
                      <span className="inline-block rounded-sm bg-background px-1.5 py-0.5 text-[10px] font-bold uppercase text-foreground">
                        NOW
                      </span>
                    ) : stop.etaMin != null ? (
                      <span className="flex flex-col items-end leading-tight">
                        <span
                          className={cn(
                            "text-[11px] font-semibold",
                            isNext
                              ? "rounded-sm bg-foreground px-1.5 py-0.5 text-[10px] font-bold text-background"
                              : "text-foreground/85",
                          )}
                        >
                          ~{stop.etaMin}min
                        </span>
                        <span className="mt-0.5 text-[10px] font-medium text-muted-foreground">
                          {formatEtaClockIst(stop.etaMin)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">—</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
