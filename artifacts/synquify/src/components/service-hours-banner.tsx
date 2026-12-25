import { Moon, Clock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CityServiceStatus } from "@/lib/service-hours";

interface ServiceHoursBannerProps {
  status: CityServiceStatus | null;
  /** Optional scheduled departure time label (e.g. "11:45 PM") for Trip Planner "Schedule for later". */
  scheduledTimeLabel?: string;
  /** Visual variant: "floating" overlays the Live map; "inline" sits inside Routes or Trip Planner. */
  variant?: "floating" | "inline";
  /** Optional dismiss handler (used for floating map banner so user can clear it if desired). */
  onDismiss?: () => void;
  className?: string;
  testId?: string;
}

export function ServiceHoursBanner({
  status,
  scheduledTimeLabel,
  variant = "inline",
  onDismiss,
  className,
  testId,
}: ServiceHoursBannerProps) {
  if (!status || status.isRunning) return null;

  const isScheduled = Boolean(scheduledTimeLabel);

  return (
    <div
      role="status"
      data-testid={testId ?? "service-hours-stopped-banner"}
      className={cn(
        "rounded-xl border border-amber-500/45 bg-amber-50 text-amber-950 shadow-sm dark:border-amber-400/35 dark:bg-amber-950/85 dark:text-amber-50",
        variant === "floating"
          ? "pointer-events-auto px-3.5 py-2.5 shadow-md backdrop-blur-md"
          : "px-3.5 py-3",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-500/20 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">
          <Moon className="h-3.5 w-3.5" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-bold leading-snug">
            {isScheduled
              ? `${status.cityName} (${status.operator}) public buses don't usually run at ${scheduledTimeLabel} IST`
              : `${status.cityName} (${status.operator}) public buses have usually stopped by now`}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-snug text-amber-900/90 dark:text-amber-100/90">
            <span>
              {status.stoppedServiceDayName} service usually ends around{" "}
              <strong className="font-semibold">{status.stoppedAtLabel} IST</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3 shrink-0" />
              Usually restarts{" "}
              <strong className="font-semibold">{status.nextStartSummary}</strong>
              {!isScheduled && status.countdownLabel && (
                <span className="opacity-80">({status.countdownLabel})</span>
              )}
            </span>
          </div>

          <p className="mt-1 text-[10px] leading-snug text-amber-900/75 dark:text-amber-200/75">
            Approximate hours, not an official timetable. {status.nightNote}
          </p>
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss service hours notice"
            data-testid="button-dismiss-service-banner"
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-amber-900/70 transition-colors hover:bg-amber-500/20 hover:text-amber-950 dark:text-amber-200/70 dark:hover:text-amber-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
