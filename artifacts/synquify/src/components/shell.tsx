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
    <Link href="/" className="flex items-center" data-testid="link-home">
      <span className="text-[18px] font-extrabold tracking-[-0.04em]">
        Synquify
      </span>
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
