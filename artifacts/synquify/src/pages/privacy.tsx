import {
  useGetTransitSummary,
  getGetTransitSummaryQueryKey,
} from "@workspace/api-client-react";
import { REFRESH_MS } from "@/lib/transit";

export default function PrivacyPage() {
  const summary = useGetTransitSummary({
    query: {
      queryKey: getGetTransitSummaryQueryKey(),
      refetchInterval: REFRESH_MS,
    },
  });
  const s = summary.data;

  const rules = [
    [
      "100% open public transit feeds",
      "Synquify displays exclusively real-time, open-access public bus GPS feeds (via Reclaim City GTFS-RT) for supported cities—zero simulated fleet data and zero user-submitted tracking.",
    ],
    [
      "Read-only, zero user data stored",
      "Synquify does not collect, store, or process any personal information, check-ins, or user submissions. There is no user database of riders or trips.",
    ],
    [
      "Zero accounts, zero logins",
      "No sign-ups, emails, phone numbers, or profiles. Every live map view, route lookup, and stop search works completely anonymously.",
    ],
    [
      "Zero device GPS access",
      "Synquify never asks for your device's location or tracks where you are standing. You simply pick a city, route, bus, or stop directly on the map.",
    ],
    [
      "Zero cookies & zero tracking IDs",
      "No tracking cookies, third-party analytics pixels, ad trackers, or browser fingerprints. Your visit leaves no cross-session trail.",
    ],
    [
      "No IP logging or search history",
      "Server access logs strip query parameters and never persist raw IP addresses or search queries. Referrer-Policy is set to no-referrer.",
    ],
  ];

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-6 md:py-14">
      <div className="rise text-[11px] font-semibold uppercase tracking-[.14em] text-muted-foreground">
        Guarantees
      </div>
      <h1 className="rise mt-1 text-4xl font-extrabold leading-[0.95] tracking-[-0.05em] md:text-7xl">
        We can't leak
        <br />
        what we never collect.
      </h1>

      <div className="mt-10 grid grid-cols-2 bg-foreground text-background md:grid-cols-4">
        {[
          ["Open-feed cities", s ? `${s.liveCitiesCount}` : null],
          ["User data stored", "0 bytes"],
          ["Tracking cookies", "0"],
          ["Accounts required", "None"],
        ].map(([k, v]) => (
          <div
            key={k as string}
            className="border-r border-b border-background/20 p-4 last:border-r-0 md:border-b-0 md:p-6"
          >
            <div className="text-[11px] font-semibold uppercase tracking-[.1em] opacity-60">
              {k}
            </div>
            <div className="mt-1 font-mono text-2xl tnum md:text-4xl">
              {summary.isLoading && v === null ? (
                <span className="inline-block h-8 w-14 animate-pulse bg-background/20" />
              ) : (
                (v ?? "—")
              )}
            </div>
          </div>
        ))}
      </div>

      <ol className="mt-12">
        {rules.map(([t, d], i) => (
          <li
            key={t}
            className="rise grid grid-cols-[2.5rem_1fr] gap-x-4 border-t border-foreground py-6 md:grid-cols-[4rem_16rem_1fr]"
            style={{ animationDelay: `${i * 40}ms` }}
          >
            <span className="font-mono text-sm text-muted-foreground tnum">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h2 className="text-xl font-bold tracking-[-0.03em]">{t}</h2>
            <p className="col-start-2 mt-1 text-[15px] leading-relaxed text-foreground/70 md:col-start-3 md:mt-0">
              {d}
            </p>
          </li>
        ))}
      </ol>
      <p className="border-t border-foreground pt-6 text-[12px] text-muted-foreground">
        Map tiles are served by OpenStreetMap. Live vehicle GPS, route stops,
        and stop arrival feeds are provided by Reclaim City GTFS-Realtime
        (maps.reclaim.city).
      </p>
    </div>
  );
}
