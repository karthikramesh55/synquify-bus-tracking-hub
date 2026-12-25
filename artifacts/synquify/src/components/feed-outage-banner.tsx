import { WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFeedOutage } from "@/lib/feed-outage";

export function FeedOutageBanner({ cityId, className }: { cityId: string; className?: string }) {
  const lastUpdate = useFeedOutage(cityId);
  if (!lastUpdate) return null;

  const when = lastUpdate.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  return (
    <div
      role="status"
      data-testid="feed-outage-banner"
      className={cn(
        "flex items-start gap-2.5 rounded-xl border border-foreground/30 bg-background px-3.5 py-3 shadow-sm",
        className,
      )}
    >
      <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 text-[11px] leading-snug">
        <div className="text-[12px] font-bold">Live tracking is unavailable in this city</div>
        <p className="mt-0.5 text-muted-foreground">
          The GPS feed last updated on {when} IST, so no live public buses are shown.
        </p>
      </div>
    </div>
  );
}
