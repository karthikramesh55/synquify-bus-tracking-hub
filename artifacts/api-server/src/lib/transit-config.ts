/**
 * Privacy & Crowdsourcing City Configuration for Synquify.
 *
 * Cities listed here do NOT currently have an open real-time GTFS-RT bus GPS feed.
 * Interested travellers can anonymously pledge support and submit privacy-first,
 * coordinate-fuzzed live check-ins to bootstrap community transit visibility.
 */

export interface CrowdsourceCityConfig {
  id: string;
  name: string;
  state: string;
  operator: string;
  centerLat: number;
  centerLng: number;
  bounds: {
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  };
  sampleRoutes: readonly string[];
  feedStatus: string;
}

export const PRIVACY_CONFIG = {
  /** Automatic check-in lifetime in minutes (45-60 min privacy window) */
  ttlMinutes: 50,
  /** Number of community "Outdated" flags required to hide a report */
  outdatedThreshold: 3,
  /** Approximate grid precision in meters for 3-decimal-place snapping */
  gridPrecisionMeters: 100,
} as const;

export const CROWDSOURCE_CITIES: readonly CrowdsourceCityConfig[] = [
  {
    id: "coimbatore",
    name: "Coimbatore",
    state: "Tamil Nadu",
    operator: "TNSTC Coimbatore",
    centerLat: 11.0168,
    centerLng: 76.9558,
    bounds: { minLat: 10.65, maxLat: 11.35, minLng: 76.65, maxLng: 77.35 },
    sampleRoutes: ["1", "1A", "3", "10A", "16", "20A", "33A", "45", "70", "96", "S1", "S18"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "kochi",
    name: "Kochi",
    state: "Kerala",
    operator: "KSRTC & Private City",
    centerLat: 9.9312,
    centerLng: 76.2673,
    bounds: { minLat: 9.65, maxLat: 10.25, minLng: 76.0, maxLng: 76.55 },
    sampleRoutes: ["C1", "C2", "C4", "K1", "K5", "E1", "M1", "A1"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "madurai",
    name: "Madurai",
    state: "Tamil Nadu",
    operator: "TNSTC Madurai",
    centerLat: 9.9252,
    centerLng: 78.1198,
    bounds: { minLat: 9.65, maxLat: 10.2, minLng: 77.85, maxLng: 78.4 },
    sampleRoutes: ["48", "48A", "77", "99", "23", "14", "S2", "M1"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "jaipur",
    name: "Jaipur",
    state: "Rajasthan",
    operator: "JCTSL",
    centerLat: 26.9124,
    centerLng: 75.7873,
    bounds: { minLat: 26.6, maxLat: 27.2, minLng: 75.5, maxLng: 76.1 },
    sampleRoutes: ["AC1", "AC2", "AC5", "3A", "7", "9A", "15", "26"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "indore",
    name: "Indore",
    state: "Madhya Pradesh",
    operator: "AICTSL / iBus",
    centerLat: 22.7196,
    centerLng: 75.8577,
    bounds: { minLat: 22.45, maxLat: 23.0, minLng: 75.6, maxLng: 76.15 },
    sampleRoutes: ["M1", "M5", "M10", "C1", "C2", "R1", "iBus-1", "iBus-2"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "visakhapatnam",
    name: "Visakhapatnam",
    state: "Andhra Pradesh",
    operator: "APSRTC City",
    centerLat: 17.6868,
    centerLng: 83.2185,
    bounds: { minLat: 17.4, maxLat: 18.0, minLng: 82.95, maxLng: 83.5 },
    sampleRoutes: ["28", "28A", "38", "400", "900K", "10K", "68K", "55"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "mysuru",
    name: "Mysuru",
    state: "Karnataka",
    operator: "KSRTC City",
    centerLat: 12.2958,
    centerLng: 76.6394,
    bounds: { minLat: 12.05, maxLat: 12.55, minLng: 76.4, maxLng: 76.9 },
    sampleRoutes: ["119", "129", "201", "266", "303", "61", "95", "116"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
  {
    id: "surat",
    name: "Surat",
    state: "Gujarat",
    operator: "Sitilink BRTS",
    centerLat: 21.1702,
    centerLng: 72.8311,
    bounds: { minLat: 20.9, maxLat: 21.45, minLng: 72.55, maxLng: 73.1 },
    sampleRoutes: ["1", "2", "11", "14", "17", "19", "102", "206"],
    feedStatus: "No open live GPS feed — community crowdsourcing open",
  },
] as const;

export const CROWDSOURCE_CITY_MAP = new Map<string, CrowdsourceCityConfig>(
  CROWDSOURCE_CITIES.map((c) => [c.id, c]),
);
