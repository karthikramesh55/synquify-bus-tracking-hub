import L from "leaflet";

export interface ToyBusIconOptions {
  route: string;
  status: "moving" | "delayed" | "crowded" | "stopped";
  selected: boolean;
  hovered: boolean;
  facingLeft: boolean;
  rolling: boolean;
}

/**
 * Generates a monochrome miniature "toy bus" Leaflet divIcon with a crisp
 * route-number roof badge, windows, headlight, and wheels.
 *
 * - Moving / Crowded: solid black chassis, white windows
 * - Delayed / Stopped: inverted white chassis with black outline
 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function createToyBusIcon(opts: ToyBusIconOptions): L.DivIcon {
  const safeRoute = escapeHtml(String(opts.route ?? ""));
  const inv = !opts.selected && (opts.status === "delayed" || opts.status === "stopped");
  const bodyFill = opts.selected ? "#16a34a" : inv ? "#f7f7f5" : "#111111";
  const bodyStroke = opts.selected ? "#14532d" : "#111111";
  const windowFill = opts.selected ? "#ffffff" : inv ? "#111111" : "#f7f7f5";
  const wheelFill = opts.selected ? "#14532d" : "#111111";
  const hubFill = "#f7f7f5";

  const svg = `
    <svg class="sq-bus-svg ${opts.facingLeft ? "flip" : ""}" width="44" height="28" viewBox="0 0 44 28" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g class="sq-bus-body">
        <rect x="13" y="2" width="14" height="3" rx="1.5" fill="${bodyStroke}" />
        <rect x="3" y="4.5" width="38" height="17" rx="5.5" fill="${bodyFill}" stroke="${bodyStroke}" stroke-width="2" />
        <rect x="7" y="8" width="6.5" height="6" rx="1.5" fill="${windowFill}" />
        <rect x="15.5" y="8" width="6.5" height="6" rx="1.5" fill="${windowFill}" />
        <rect x="24" y="8" width="6.5" height="6" rx="1.5" fill="${windowFill}" />
        <path d="M32.5 8H36C37.5 8 38.5 9.1 38.5 10.6V14H32.5V8Z" fill="${windowFill}" />
        <line x1="6" y1="17.2" x2="38" y2="17.2" stroke="${windowFill}" stroke-width="1.2" stroke-opacity="0.45" />
        <circle cx="38.5" cy="17.2" r="1.4" fill="${inv ? "#111111" : "#ffffff"}" />
        <circle cx="12.5" cy="22" r="4.2" fill="${wheelFill}" stroke="#f7f7f5" stroke-width="1.4" />
        <circle cx="12.5" cy="22" r="1.5" fill="${hubFill}" />
        <circle cx="31.5" cy="22" r="4.2" fill="${wheelFill}" stroke="#f7f7f5" stroke-width="1.4" />
        <circle cx="31.5" cy="22" r="1.5" fill="${hubFill}" />
      </g>
    </svg>
  `;

  const classes = [
    "sq-bus-wrap",
    `s-${opts.status}`,
    inv ? "inv" : "",
    opts.selected ? "sel" : "",
    opts.hovered ? "hovered" : "",
    opts.rolling ? "rolling" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return L.divIcon({
    className: "sq-marker",
    iconSize: [0, 0],
    html: `<div class="${classes}"><div class="sq-bus-tag"><span class="sq-bus-dot"></span>${safeRoute}</div>${svg}<div class="sq-bus-shadow"></div><div class="sq-bus-ring"></div></div>`,
  });
}
