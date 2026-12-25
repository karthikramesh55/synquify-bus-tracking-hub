import { Link } from "wouter";
import { useFeedOutage } from "@/lib/feed-outage";
import {
  ArrowRight,
  Check,
  Code2,
  Cookie,
  Heart,
  MapPin,
  MonitorSmartphone,
  Navigation,
  ShieldCheck,
  Sparkles,
  UserX,
  X,
} from "lucide-react";

const CITIES = [
  { id: "chennai", name: "Chennai" },
  { id: "bengaluru", name: "Bengaluru" },
  { id: "delhi", name: "Delhi" },
  { id: "mumbai", name: "Mumbai" },
  { id: "pune", name: "Pune" },
  { id: "ahmedabad", name: "Ahmedabad" },
  { id: "telangana", name: "Telangana (Hyderabad)" },
  { id: "andhra", name: "Andhra Pradesh" },
  { id: "odisha", name: "Odisha" },
  { id: "haryana", name: "Haryana" },
  { id: "chandigarh", name: "Chandigarh" },
  { id: "gurugram", name: "Gurugram" },
];

// Live feed credits: city id, operator, and the feed's path on maps.reclaim.city.
const FEED_CREDITS = [
  { id: "chennai", operator: "Metropolitan Transport Corporation (MTC)", slug: "mapsv2" },
  { id: "bengaluru", operator: "Bangalore Metropolitan Transport Corporation (BMTC)", slug: "bengaluru" },
  { id: "delhi", operator: "Delhi Transport Corporation (DTC) and Cluster buses", slug: "delhi" },
  { id: "mumbai", operator: "BEST and Mumbai region bus operators", slug: "mumbai" },
  { id: "pune", operator: "Pune Mahanagar Parivahan Mahamandal (PMPML)", slug: "pune" },
  { id: "ahmedabad", operator: "Ahmedabad Municipal Transport Service (AMTS)", slug: "amts" },
  { id: "telangana", operator: "Telangana State Road Transport Corporation (TGSRTC)", slug: "tgsrtc" },
  { id: "andhra", operator: "Andhra Pradesh State Road Transport Corporation (APSRTC)", slug: "apsrtc" },
  { id: "odisha", operator: "Odisha State Road Transport Corporation (OSRTC)", slug: "osrtc" },
  { id: "haryana", operator: "Haryana Roadways", slug: "hr" },
  { id: "chandigarh", operator: "Chandigarh tricity bus operators, including CTU", slug: "tricity" },
  { id: "gurugram", operator: "Gurugram Metropolitan City Bus Limited (GMCBL)", slug: "gurugram" },
];

const COMPARISON_ROWS = [
  {
    topic: "Seeing where the bus actually is",
    synquify: "Real buses moving live along the road, with stop-by-stop progress.",
    others: "Often guesses from printed timetables that ignore real traffic.",
  },
  {
    topic: "Account & phone number",
    synquify: "Never asked. Open the page and start tracking in one second.",
    others: "Login walls, phone OTPs, email sign-ups, and profile prompts.",
  },
  {
    topic: "App download & phone storage",
    synquify: "Runs straight in your browser: 0 MB to install, zero updates.",
    others: "Heavy apps that eat storage, drain battery, and push spam alerts.",
  },
  {
    topic: "Clutter & distractions",
    synquify: "Built purely for city buses: clean black-and-green map, zero ads.",
    others: "Crowded with restaurant pins, sponsored banners, and cab upsells.",
  },
  {
    topic: "Your privacy",
    synquify: "Never asks for your GPS location, never tracks or sells your trips.",
    others: "Collects location history, ad IDs, and shares data across apps.",
  },
];

const PILLARS = [
  {
    icon: UserX,
    title: "Zero accounts, ever",
    description:
      "No sign-up screens, no passwords to forget, no phone number or OTP required. Whether you take the bus twice a day or once a year, you just open Synquify and go.",
  },
  {
    icon: MonitorSmartphone,
    title: "Effortless on phone & desktop",
    description:
      "Planning your commute on a laptop at home or checking if you need to run on your smartphone at the stop, the layout adapts cleanly to any screen size so the live map stays front and center.",
  },
  {
    icon: Code2,
    title: "Open-source & free",
    description:
      "No paid plans, no locked features, no pop-up ads. Synquify is built in the open so anyone can inspect how it works, suggest improvements, or help bring more cities onboard.",
  },
  {
    icon: ShieldCheck,
    title: "Built for real peace of mind",
    description:
      "Synquify never asks for your device's location and never keeps a history of the routes or stops you search. What you look up stays strictly between you and your screen.",
  },
];

export default function AboutPage() {
  const puneOutage = useFeedOutage("pune");
  return (
    <div className="flex flex-1 flex-col bg-background text-foreground">
      {/* Hero Section — Home-page feel in Synquify's black & green palette */}
      <section className="relative overflow-hidden border-b border-foreground/15 bg-foreground text-background">
        {/* Subtle green ambient glow accents */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-green-600/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 left-1/4 h-72 w-72 rounded-full bg-green-500/15 blur-3xl"
        />

        <div className="relative mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 md:py-20">
          <h1 className="rise whitespace-nowrap text-[clamp(1.2rem,5.3vw,3.15rem)] font-extrabold leading-[1.08] tracking-[-0.04em]">
            Know exactly which{" "}
            <span className="relative mx-[0.06em] inline-block">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-1.5 inset-y-0.5 rounded-full bg-green-500/35 blur-md"
              />
              <span className="relative text-green-400 drop-shadow-[0_0_14px_rgba(74,222,128,0.75)]">
                bus
              </span>
            </span>{" "}
            to take
          </h1>

          <p className="rise mt-5 max-w-2xl text-[15px] leading-relaxed text-background/75 sm:text-[17px]">
            Introducing Synquify - Your favorite open-source desi bus route
            tracker with your privacy as a priority
          </p>

          <div className="rise mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/"
              data-testid="button-about-open-live"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-green-600 px-5 text-[14px] font-bold text-white transition-colors hover:bg-green-500"
            >
              <span>Open Live Map</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/?plan=1"
              data-testid="button-about-plan-route"
              className="inline-flex h-11 items-center gap-2 rounded-full border border-background/25 bg-background/10 px-5 text-[14px] font-semibold text-background transition-colors hover:bg-background hover:text-foreground"
            >
              <Navigation className="h-4 w-4" />
              <span>Find your optimal bus route</span>
            </Link>
            <Link
              href="/routes"
              data-testid="button-about-browse-routes"
              className="inline-flex h-11 items-center gap-2 rounded-full border border-background/20 px-5 text-[14px] font-semibold text-background/85 transition-colors hover:border-background hover:text-background"
            >
              <span>Browse Live Routes</span>
            </Link>
          </div>

          {/* Quick city jump pills */}
          <div className="rise mt-9 border-t border-background/15 pt-6">
            <div className="text-[11px] font-semibold uppercase tracking-[.12em] text-background/55">
              Live right now in {CITIES.length - (puneOutage ? 1 : 0)} Indian cities and regions. Jump straight in:
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {CITIES.map((city) => (
                <Link
                  key={city.id}
                  href={`/?city=${city.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-background/20 bg-background/5 px-3.5 py-1.5 text-[12px] font-semibold text-background transition-colors hover:border-green-400 hover:bg-green-600 hover:text-white"
                >
                  <MapPin className="h-3 w-3 text-green-400" />
                  <span>
                    {city.name}
                    {city.id === "pune" && puneOutage && " (not live)"}
                  </span>
                </Link>
              ))}
              <span className="inline-flex items-center rounded-full border border-dashed border-background/20 px-3.5 py-1.5 text-[12px] font-medium text-background/55">
                + More cities coming soon
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* What Synquify Is About */}
      <section className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 md:py-16">
        <div className="grid gap-8 md:grid-cols-[1fr_1.35fr] md:items-start">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-green-700">
              <Sparkles className="h-3.5 w-3.5" />
              What is Synquify?
            </div>
            <h2 className="mt-2 text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] md:text-4xl">
              Your calm, honest companion for everyday Indian bus rides.
            </h2>
          </div>
          <div className="space-y-4 text-[15px] leading-relaxed text-foreground/80">
            <p>
              Public buses keep Indian cities moving, yet figuring out{" "}
              <em>where your bus actually is</em> or{" "}
              <em>which bus gets you there fastest</em> still feels like a
              guessing game. Synquify fixes that in one clean, fast web page
              anyone can use, from college students and daily office commuters
              to parents, grandparents, and first-time visitors.
            </p>
            <p>
              Pick your city, type any bus number or stop name, and watch live
              buses glide along real streets with stop-by-stop progress and
              estimated minutes to each stop. Not sure which bus to catch? Tap{" "}
              <strong className="font-semibold text-foreground">
                Find your optimal bus route
              </strong>{" "}
              and enter where you&apos;re starting and heading, and we&apos;ll
              show you the quickest direct or transfer options right away.
            </p>
          </div>
        </div>

        {/* 4 Clean Value Pillars */}
        <div className="mt-12 grid gap-4 sm:grid-cols-2">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-xl border border-foreground/15 bg-background p-6 transition-colors hover:border-foreground"
              >
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-green-600/12 text-green-700">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-extrabold tracking-[-0.02em]">
                  {item.title}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-foreground/75">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Why Synquify vs Other Bus Apps & Google Maps */}
      <section className="border-y border-foreground/12 bg-foreground/[0.025]">
        <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 md:py-16">
          <div className="max-w-2xl">
            <div className="text-[11px] font-bold uppercase tracking-[.14em] text-green-700">
              How it compares
            </div>
            <h2 className="mt-2 text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] md:text-4xl">
              Why commuters pick Synquify over other bus apps &amp; Google Maps
            </h2>
            <p className="mt-2.5 text-[15px] text-foreground/70">
              General maps try to sell you restaurants, cabs, and everything in
              between. Synquify does one thing exceptionally well: getting you
              on your bus without friction.
            </p>
          </div>

          <div className="mt-8 overflow-hidden rounded-xl border border-foreground bg-background">
            {/* Desktop header */}
            <div className="hidden grid-cols-[1.1fr_1.45fr_1.45fr] border-b border-foreground bg-foreground text-[11px] font-bold uppercase tracking-[.1em] text-background md:grid">
              <div className="px-5 py-3.5">What matters</div>
              <div className="border-l border-background/15 px-5 py-3.5 text-green-400">
                Synquify
              </div>
              <div className="border-l border-background/15 px-5 py-3.5 text-background/70">
                Other Bus Apps &amp; Google Maps
              </div>
            </div>

            <div className="divide-y divide-foreground/12">
              {COMPARISON_ROWS.map((row) => (
                <div
                  key={row.topic}
                  className="grid gap-3 p-4 md:grid-cols-[1.1fr_1.45fr_1.45fr] md:gap-0 md:p-0"
                >
                  <div className="text-[14px] font-extrabold tracking-[-0.01em] md:px-5 md:py-4">
                    {row.topic}
                  </div>
                  <div className="flex items-start gap-2 rounded-lg bg-green-600/[0.06] p-3 text-[13.5px] leading-snug text-foreground md:rounded-none md:border-l md:border-foreground/10 md:px-5 md:py-4">
                    <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-green-600 text-white">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                    <div>
                      <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[.08em] text-green-700 md:hidden">
                        Synquify
                      </span>
                      {row.synquify}
                    </div>
                  </div>
                  <div className="flex items-start gap-2 rounded-lg bg-foreground/[0.03] p-3 text-[13.5px] leading-snug text-foreground/65 md:rounded-none md:border-l md:border-foreground/10 md:bg-transparent md:px-5 md:py-4">
                    <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border border-foreground/25 text-foreground/50">
                      <X className="h-2.5 w-2.5 stroke-[2.5]" />
                    </span>
                    <div>
                      <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[.08em] text-muted-foreground md:hidden">
                        Other Apps &amp; Google Maps
                      </span>
                      {row.others}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Honest Privacy & Plain-English GAESA Cookie Explanation */}
      <section className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 md:py-16">
        <div className="rounded-2xl border border-foreground bg-background p-6 sm:p-8 md:p-10">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-foreground text-green-400">
              <Cookie className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[.14em] text-green-700">
                Plain-English Privacy Promise
              </div>
              <h2 className="text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
                No sneaky trackers, and an honest note about GAESA
              </h2>
            </div>
          </div>

          <div className="mt-6 grid gap-6 md:grid-cols-2">
            <div className="space-y-3 text-[14.5px] leading-relaxed text-foreground/80">
              <p>
                Most websites quietly load dozens of hidden ad trackers that
                follow you from site to site.{" "}
                <strong className="font-semibold text-foreground">
                  Synquify has zero ad trackers, zero analytics cookies, and
                  zero user accounts.
                </strong>{" "}
                We don&apos;t know your name, your email, your phone number, or
                where you live, and we prefer it that way.
              </p>
              <p>
                We can&apos;t leak or sell your personal data because we simply
                never collect it in the first place.
              </p>
            </div>

            <div className="rounded-xl border border-green-600/30 bg-green-600/[0.05] p-5">
              <div className="flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-[.08em] text-green-800">
                <ShieldCheck className="h-4 w-4 text-green-700" />
                What is the GAESA cookie?
              </div>
              <p className="mt-2.5 text-[13.5px] leading-relaxed text-foreground/80">
                If you ever inspect your browser&apos;s cookies while visiting
                Synquify, you may notice one small technical cookie named{" "}
                <strong className="font-mono font-bold text-foreground">
                  GAESA
                </strong>
                . It is set automatically by the cloud hosting platform (Google
                App Engine) purely to keep your connection stable and route
                requests to the fastest server.
              </p>
              <ul className="mt-3 space-y-1.5 text-[13px] font-medium text-foreground/85">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-green-700" />
                  <span>100% harmless: only helps keep the site fast &amp; reliable</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-green-700" />
                  <span>Does not identify you or track your browsing history</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-green-700" />
                  <span>Never used for ads, profiling, or selling data</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Credits for every live feed used */}
      <section
        className="mx-auto w-full max-w-5xl px-4 pb-12 sm:px-6 md:pb-16"
        data-testid="section-feed-credits"
      >
        <div className="text-[11px] font-bold uppercase tracking-[.14em] text-green-700">
          Credits
        </div>
        <h2 className="mt-2 text-3xl font-extrabold tracking-[-0.03em] md:text-4xl">
          Thank you for the live feeds
        </h2>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-foreground/75">
          Every live bus on Synquify reaches us through{" "}
          <a
            href="https://maps.reclaim.city"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-foreground underline"
          >
            reclaim.city
          </a>
          , a free and open public-interest project. Our sincere thanks to
          reclaim.city for its support, and to the operators whose buses these
          feeds follow.
        </p>
        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {FEED_CREDITS.map((feed) => (
            <li key={feed.id} className="rounded-xl border border-foreground/15 bg-background p-4">
              <div className="text-[11px] font-bold uppercase tracking-[.1em] text-muted-foreground">
                {CITIES.find((c) => c.id === feed.id)?.name}
              </div>
              <div className="mt-1 text-[14px] font-bold leading-snug">{feed.operator}</div>
              <a
                href={`https://maps.reclaim.city/${feed.slug}/`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-block text-[12px] font-semibold text-green-700 underline"
              >
                Feed via reclaim.city
              </a>
            </li>
          ))}
        </ul>
      </section>

      {/* Open-Source & Ready-to-Ride Closing Banner */}
      <section className="mx-auto w-full max-w-5xl px-4 pb-14 sm:px-6 md:pb-20">
        <div className="flex flex-col justify-between gap-6 rounded-2xl bg-foreground p-7 text-background sm:p-10 md:flex-row md:items-center">
          <div className="max-w-xl">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[.12em] text-green-400">
              <Heart className="h-3.5 w-3.5 fill-green-400 text-green-400" />
              Open-Source &amp; Free
            </div>
            <h2 className="mt-2 text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">
              Your bus is probably closer than you think.
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-background/75">
              Map streets come from OpenStreetMap and live public bus positions
              come from Reclaim City&apos;s open transit feeds. Want to see the
              code or help improve Synquify? It&apos;s all open on GitHub.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-green-600 px-5 text-[14px] font-bold text-white transition-colors hover:bg-green-500"
            >
              <span>Track a bus now</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="https://github.com/karthikramesh55/synquify-bus-tracking-hub"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="link-about-github"
              className="inline-flex h-11 items-center gap-2 rounded-full border border-background/25 px-5 text-[14px] font-semibold text-background transition-colors hover:bg-background hover:text-foreground"
            >
              <Code2 className="h-4 w-4" />
              <span>View on GitHub</span>
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
