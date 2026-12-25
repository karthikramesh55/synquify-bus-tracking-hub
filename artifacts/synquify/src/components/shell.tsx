import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Menu, Navigation, X, Coffee } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/about", label: "About" },
  { href: "/", label: "Live" },
  { href: "/routes", label: "Routes" },
];

export function Wordmark() {
  return (
    <Link href="/" className="flex items-center gap-1.5" data-testid="link-home">
      <span className="text-[18px] font-extrabold tracking-[-0.04em]">
        Synquify
      </span>
      <svg
        viewBox="0 0 44 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-[22px] w-[35px] shrink-0"
        aria-hidden="true"
        data-testid="icon-header-bus"
      >
        <rect x="13" y="2" width="14" height="3" rx="1.5" fill="#14532d" />
        <rect x="3" y="4.5" width="38" height="17" rx="5.5" fill="#16a34a" stroke="#14532d" strokeWidth="2" />
        <rect x="7" y="8" width="6.5" height="6" rx="1.5" fill="#ffffff" />
        <rect x="15.5" y="8" width="6.5" height="6" rx="1.5" fill="#ffffff" />
        <rect x="24" y="8" width="6.5" height="6" rx="1.5" fill="#ffffff" />
        <path d="M32.5 8H36C37.5 8 38.5 9.1 38.5 10.6V14H32.5V8Z" fill="#ffffff" />
        <line x1="6" y1="17.2" x2="38" y2="17.2" stroke="#ffffff" strokeWidth="1.2" strokeOpacity="0.45" />
        <circle cx="38.5" cy="17.2" r="1.4" fill="#ffffff" />
        <circle cx="12.5" cy="22" r="4.2" fill="#14532d" stroke="#f7f7f5" strokeWidth="1.4" />
        <circle cx="12.5" cy="22" r="1.5" fill="#f7f7f5" />
        <circle cx="31.5" cy="22" r="4.2" fill="#14532d" stroke="#f7f7f5" strokeWidth="1.4" />
        <circle cx="31.5" cy="22" r="1.5" fill="#f7f7f5" />
      </svg>
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const plannerActive = loc === "/" && params.get("plan") === "1";
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [loc]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleTogglePlanner = () => {
    setMenuOpen(false);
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
      <header className="sticky top-0 z-[2000] flex h-14 items-center justify-between gap-1.5 border-b border-foreground/10 bg-background/90 px-3 backdrop-blur-md sm:gap-2 sm:px-4 md:px-6">
        <Wordmark />
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleTogglePlanner}
            data-testid="button-open-planner"
            className={cn(
              "inline-flex h-9 min-w-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold leading-tight transition-colors sm:gap-1.5 sm:px-3.5 sm:text-[13px]",
              plannerActive
                ? "border-green-600 bg-green-600 text-white"
                : "border-foreground bg-foreground text-background hover:opacity-90",
            )}
          >
            <Navigation className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:whitespace-nowrap">Find your optimal public bus route</span>
          </button>

          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              data-testid="button-header-menu"
              className={cn(
                "grid h-9 w-9 place-items-center rounded-full border transition-colors",
                menuOpen
                  ? "border-foreground bg-foreground text-background"
                  : "border-foreground/20 bg-background text-foreground hover:border-foreground",
              )}
            >
              {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            {menuOpen && (
              <nav
                role="menu"
                aria-label="Primary navigation"
                data-testid="header-nav-dropdown"
                className="absolute right-0 top-[calc(100%+8px)] z-[2100] w-44 overflow-hidden rounded-xl border border-foreground/15 bg-background/95 p-1.5 shadow-[0_14px_34px_-12px_rgba(0,0,0,0.28)] backdrop-blur-md"
              >
                {NAV.map((n) => {
                  const active = loc === n.href;
                  return (
                    <Link
                      key={n.href}
                      href={n.href}
                      role="menuitem"
                      onClick={() => setMenuOpen(false)}
                      data-testid={`link-nav-${n.label.toLowerCase()}`}
                      className={cn(
                        "flex items-center justify-between rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors",
                        active
                          ? "bg-foreground text-background"
                          : "text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground",
                      )}
                    >
                      <span>{n.label}</span>
                      {active && (
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      )}
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>
        </div>
      </header>
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="border-t border-foreground/10 bg-background px-4 py-2.5 text-center text-[12px] text-muted-foreground [-webkit-text-size-adjust:100%] [text-size-adjust:100%]">
        Made with ❤️ by{" "}
        <a
          href="https://github.com/karthikramesh55/synquify-bus-tracking-hub"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-foreground underline underline-offset-2 transition-opacity hover:opacity-75"
          data-testid="link-footer-author"
        >
          Shinøbii (シノビイ)
        </a>{" "}
        |{" "}
        <a
          href="https://buymeacoffee.com/shinobii"
          target="_blank"
          rel="noopener noreferrer"
          className="whitespace-nowrap font-semibold text-foreground underline underline-offset-2 transition-opacity hover:opacity-75"
          data-testid="link-footer-coffee"
        >
          <Coffee className="mr-1 inline-block h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
          Buy me a Coffee
        </a>
      </footer>
    </div>
  );
}
