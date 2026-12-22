import type { ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Navigation } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Live" },
  { href: "/routes", label: "Routes" },
  { href: "/privacy", label: "Privacy" },
];

export function Wordmark() {
  return (
    <Link href="/" className="flex items-center gap-1.5" data-testid="link-home">
      <span className="text-[18px] font-extrabold tracking-[-0.04em]">
        Synquify
      </span>
      <svg
        viewBox="0 0 28 20"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-[19px] w-[26px] shrink-0 text-foreground"
        aria-hidden="true"
        data-testid="icon-header-bus"
      >
        <path
          d="M3.5 3C2.12 3 1 4.12 1 5.5V14.5C1 15.33 1.67 16 2.5 16H4.1C4.35 14.3 5.81 13 7.58 13C9.35 13 10.81 14.3 11.06 16H17.44C17.69 14.3 19.15 13 20.92 13C22.69 13 24.15 14.3 24.4 16H25.5C26.33 16 27 15.33 27 14.5V10.4C27 9.7 26.82 9.01 26.47 8.4L24.5 4.9C23.95 3.74 22.78 3 21.5 3H3.5Z"
          fill="currentColor"
        />
        <rect x="3.5" y="5.2" width="4.4" height="3.8" rx="0.9" fill="var(--background, #ffffff)" />
        <rect x="9.3" y="5.2" width="4.4" height="3.8" rx="0.9" fill="var(--background, #ffffff)" />
        <rect x="15.1" y="5.2" width="4.4" height="3.8" rx="0.9" fill="var(--background, #ffffff)" />
        <path
          d="M21 5.2H22.2C22.72 5.2 23.2 5.5 23.43 5.97L24.75 8.55C24.89 8.82 24.69 9.15 24.38 9.15H21V5.2Z"
          fill="var(--background, #ffffff)"
        />
        <rect x="24.2" y="11.4" width="1.9" height="1.4" rx="0.5" fill="var(--background, #ffffff)" />
        <circle cx="7.58" cy="16.2" r="2.35" fill="currentColor" />
        <circle cx="7.58" cy="16.2" r="0.9" fill="var(--background, #ffffff)" />
        <circle cx="20.92" cy="16.2" r="2.35" fill="currentColor" />
        <circle cx="20.92" cy="16.2" r="0.9" fill="var(--background, #ffffff)" />
      </svg>
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const plannerActive = loc === "/" && params.get("plan") === "1";

  const handleTogglePlanner = () => {
    const next = new URLSearchParams(search);
    if (plannerActive) {
      next.delete("plan");
    } else {
      next.set("plan", "1");
    }
    const qs = next.toString();
    navigate(qs ? `/?${qs}` : "/");
  };

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="sticky top-0 z-[1000] flex h-14 items-center justify-between gap-2 border-b border-foreground/10 bg-background/90 px-4 backdrop-blur-md md:px-6">
        <Wordmark />
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={handleTogglePlanner}
            data-testid="button-open-planner"
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[12px] font-bold transition-colors sm:text-[13px]",
              plannerActive
                ? "border-green-600 bg-green-600 text-white"
                : "border-foreground bg-foreground text-background hover:opacity-90",
            )}
          >
            <Navigation className="h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-nowrap">Find your optimal bus route</span>
          </button>

          <nav className="flex items-center overflow-x-auto rounded-full border border-foreground/15 p-0.5 [scrollbar-width:none]">
            {NAV.map((n) => {
              const active = loc === n.href;
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  data-testid={`link-nav-${n.label.toLowerCase()}`}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors duration-200",
                    active
                      ? "bg-foreground text-background"
                      : "text-foreground/60 hover:text-foreground",
                  )}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="border-t border-foreground/10 bg-background px-4 py-2.5 text-center text-[12px] text-muted-foreground">
        Synquify - Your favorite desi bus route tracker | Made with ❤️ by{" "}
        <a
          href="https://github.com/karthikramesh55"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-foreground underline underline-offset-2 transition-opacity hover:opacity-75"
          data-testid="link-footer-author"
        >
          karthikramesh55
        </a>
      </footer>
    </div>
  );
}
