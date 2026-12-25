import { useEffect, useState } from "react";

/**
 * Day-of-week index matching JavaScript Date.prototype.getUTCDay():
 * 0 = Sunday, 1 = Monday, 2 = Tuesday, 3 = Wednesday,
 * 4 = Thursday, 5 = Friday, 6 = Saturday
 */
export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY_NAMES: readonly string[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface DailyServiceWindow {
  /** Regular service start in minutes from 00:00 IST (e.g. 270 = 4:30 AM). */
  startMin: number;
  /**
   * Regular service stop in minutes from 00:00 IST.
   * Values >= 1440 indicate past-midnight cutoffs belonging to that service day
   * (e.g. 1440 = 12:00 AM midnight, 1470 = 12:30 AM next morning).
   */
  endMin: number;
}

export interface CityServiceSchedule {
  cityId: string;
  cityName: string;
  operator: string;
  /** Schedule keyed by DayOfWeek (0 = Sunday .. 6 = Saturday). */
  days: Record<DayOfWeek, DailyServiceWindow>;
  /** Short honest note about limited night / airport buses outside regular hours. */
  nightNote: string;
}

function makeWeekSchedule(
  weekday: DailyServiceWindow,
  saturday: DailyServiceWindow,
  sunday: DailyServiceWindow,
): Record<DayOfWeek, DailyServiceWindow> {
  return {
    0: sunday,
    1: weekday,
    2: weekday,
    3: weekday,
    4: weekday,
    5: weekday,
    6: saturday,
  };
}

/**
 * APPROXIMATE city bus operating windows (IST). Estimates informed by partial
 * public sources, not official timetables. Day-of-week differences are unverified.
 *
 * - Chennai (MTC):       Mon–Sat 4:30 AM – 11:00 PM | Sun 5:00 AM – 10:30 PM
 * - Bengaluru (BMTC):    Mon–Sat 5:00 AM – 10:30 PM | Sun 5:30 AM – 10:00 PM
 * - Delhi (DTC/Cluster): Mon–Sat 5:00 AM – 11:30 PM | Sun 5:30 AM – 11:00 PM
 * - Mumbai (BEST & MMR): Mon–Sat 5:00 AM – 12:30 AM | Sun 5:30 AM – 12:00 AM
 * - Pune (PMPML):        Mon–Sat 5:00 AM – 11:00 PM | Sun 5:30 AM – 10:30 PM
 * - Ahmedabad (AMTS):    Mon–Sat 5:30 AM – 11:00 PM | Sun 6:00 AM – 10:30 PM
 */
export const CITY_SERVICE_SCHEDULES: Record<string, CityServiceSchedule> = {
  chennai: {
    cityId: "chennai",
    cityName: "Chennai",
    operator: "MTC",
    days: makeWeekSchedule(
      { startMin: 4 * 60 + 30, endMin: 23 * 60 },      // Mon–Fri: 4:30 AM – 11:00 PM
      { startMin: 4 * 60 + 30, endMin: 23 * 60 },      // Sat:     4:30 AM – 11:00 PM
      { startMin: 5 * 60, endMin: 22 * 60 + 30 },      // Sun:     5:00 AM – 10:30 PM
    ),
    nightNote: "A few dedicated MTC night routes may still appear on live GPS.",
  },
  bengaluru: {
    cityId: "bengaluru",
    cityName: "Bengaluru",
    operator: "BMTC",
    days: makeWeekSchedule(
      { startMin: 5 * 60, endMin: 22 * 60 + 30 },      // Mon–Fri: 5:00 AM – 10:30 PM
      { startMin: 5 * 60, endMin: 22 * 60 + 30 },      // Sat:     5:00 AM – 10:30 PM
      { startMin: 5 * 60 + 30, endMin: 22 * 60 },      // Sun:     5:30 AM – 10:00 PM
    ),
    nightNote: "Limited BMTC night and Vayu Vajra airport buses may still run.",
  },
  delhi: {
    cityId: "delhi",
    cityName: "Delhi",
    operator: "DTC & Cluster",
    days: makeWeekSchedule(
      { startMin: 5 * 60, endMin: 23 * 60 + 30 },      // Mon–Fri: 5:00 AM – 11:30 PM
      { startMin: 5 * 60, endMin: 23 * 60 + 30 },      // Sat:     5:00 AM – 11:30 PM
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },      // Sun:     5:30 AM – 11:00 PM
    ),
    nightNote: "Limited DTC Night Bus routes may still appear on live GPS.",
  },
  mumbai: {
    cityId: "mumbai",
    cityName: "Mumbai",
    operator: "BEST & MMR",
    days: makeWeekSchedule(
      { startMin: 5 * 60, endMin: 24 * 60 + 30 },      // Mon–Fri: 5:00 AM – 12:30 AM
      { startMin: 5 * 60, endMin: 24 * 60 + 30 },      // Sat:     5:00 AM – 12:30 AM
      { startMin: 5 * 60 + 30, endMin: 24 * 60 },      // Sun:     5:30 AM – 12:00 AM
    ),
    nightNote: "Sparse BEST late-night routes may still appear on live GPS.",
  },
  pune: {
    cityId: "pune",
    cityName: "Pune",
    operator: "PMPML",
    days: makeWeekSchedule(
      { startMin: 5 * 60, endMin: 23 * 60 },           // Mon–Fri: 5:00 AM – 11:00 PM
      { startMin: 5 * 60, endMin: 23 * 60 },           // Sat:     5:00 AM – 11:00 PM
      { startMin: 5 * 60 + 30, endMin: 22 * 60 + 30 }, // Sun:     5:30 AM – 10:30 PM
    ),
    nightNote: "Limited PMPML night buses on select corridors may still run.",
  },
  chandigarh: {
    cityId: "chandigarh",
    cityName: "Chandigarh",
    operator: "CTU Tricity",
    days: makeWeekSchedule(
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },
    ),
    nightNote: "A few night trips may still appear on live GPS.",
  },
  gurugram: {
    cityId: "gurugram",
    cityName: "Gurugram",
    operator: "GMCBL",
    days: makeWeekSchedule(
      { startMin: 6 * 60, endMin: 22 * 60 + 30 },
      { startMin: 6 * 60, endMin: 22 * 60 + 30 },
      { startMin: 6 * 60, endMin: 22 * 60 + 30 },
    ),
    nightNote: "A few early or late trips may still appear on live GPS.",
  },
  ahmedabad: {
    cityId: "ahmedabad",
    cityName: "Ahmedabad",
    operator: "AMTS",
    days: makeWeekSchedule(
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },      // Mon–Fri: 5:30 AM – 11:00 PM
      { startMin: 5 * 60 + 30, endMin: 23 * 60 },      // Sat:     5:30 AM – 11:00 PM
      { startMin: 6 * 60, endMin: 22 * 60 + 30 },      // Sun:     6:00 AM – 10:30 PM
    ),
    nightNote: "Limited AMTS night services from Lal Darwaja & Kalupur may still run.",
  },
};

export interface CityServiceStatus {
  cityId: string;
  cityName: string;
  operator: string;
  isRunning: boolean;
  currentDayName: string;
  /** Formatted 12h time when regular service stopped (e.g. "11:00 PM" or "12:30 AM"). */
  stoppedAtLabel: string;
  /** Day name for the service that stopped (e.g. "Sunday" or "Saturday"). */
  stoppedServiceDayName: string;
  /** Formatted 12h time when regular service starts next (e.g. "4:30 AM"). */
  nextStartTimeLabel: string;
  /** Relative day for next start ("Today" if before morning start, "Tomorrow" if after evening stop). */
  nextStartRelativeDay: "Today" | "Tomorrow";
  /** Day name when regular service starts next (e.g. "Monday"). */
  nextStartDayName: string;
  /** Full human-friendly summary, e.g. "Today (Monday) at 4:30 AM IST". */
  nextStartSummary: string;
  /** Today's operating window label, e.g. "4:30 AM – 11:00 PM IST". */
  todayWindowLabel: string;
  /** Human-friendly countdown until next start, e.g. "in 5 hr 15 min" (null when running). */
  countdownLabel: string | null;
  minutesUntilStart: number;
  nightNote: string;
}

export function formatMinutes12h(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const mm = norm % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${period}`;
}

export function formatCountdown(minutes: number): string {
  const clamped = Math.max(1, Math.round(minutes));
  const hrs = Math.floor(clamped / 60);
  const mins = clamped % 60;
  if (hrs === 0) return `in ${mins} min`;
  if (mins === 0) return `in ${hrs} hr`;
  return `in ${hrs} hr ${mins} min`;
}

function getIstParts(date: Date): { dayOfWeek: DayOfWeek; minutesOfDay: number } {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const dayOfWeek = ist.getUTCDay() as DayOfWeek;
  const minutesOfDay = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return { dayOfWeek, minutesOfDay };
}

/**
 * Evaluate regular bus service status for a city at a specific IST day-of-week
 * and minute-of-day (0..1439). Correctly handles past-midnight service cutoffs
 * (such as Mumbai BEST running until 12:30 AM the following morning).
 */
export function evaluateCityServiceAt(
  cityId: string,
  dayOfWeek: DayOfWeek,
  minutesOfDay: number,
): CityServiceStatus | null {
  const schedule = CITY_SERVICE_SCHEDULES[cityId.toLowerCase()];
  if (!schedule) return null;

  const prevDay = ((dayOfWeek + 6) % 7) as DayOfWeek;
  const nextDay = ((dayOfWeek + 1) % 7) as DayOfWeek;

  const prevWindow = schedule.days[prevDay];
  const todayWindow = schedule.days[dayOfWeek];
  const nextWindow = schedule.days[nextDay];

  // Check if yesterday's service extends past midnight into early today
  const prevSpilloverEndMin = prevWindow.endMin > 1440 ? prevWindow.endMin - 1440 : 0;
  const isInPrevDaySpillover = prevSpilloverEndMin > 0 && minutesOfDay < prevSpilloverEndMin;
  const isInTodayWindow =
    minutesOfDay >= todayWindow.startMin && minutesOfDay < Math.min(todayWindow.endMin, 1440);

  const isRunning = isInPrevDaySpillover || isInTodayWindow;
  const todayWindowLabel = `${formatMinutes12h(todayWindow.startMin)} – ${formatMinutes12h(todayWindow.endMin)} IST`;

  if (isRunning) {
    const activeWindow = isInPrevDaySpillover ? prevWindow : todayWindow;
    const activeDayName = isInPrevDaySpillover ? DAY_NAMES[prevDay] : DAY_NAMES[dayOfWeek];
    return {
      cityId: schedule.cityId,
      cityName: schedule.cityName,
      operator: schedule.operator,
      isRunning: true,
      currentDayName: DAY_NAMES[dayOfWeek],
      stoppedAtLabel: formatMinutes12h(activeWindow.endMin),
      stoppedServiceDayName: activeDayName,
      nextStartTimeLabel: formatMinutes12h(nextWindow.startMin),
      nextStartRelativeDay: "Tomorrow",
      nextStartDayName: DAY_NAMES[nextDay],
      nextStartSummary: `Tomorrow (${DAY_NAMES[nextDay]}) at ${formatMinutes12h(nextWindow.startMin)} IST`,
      todayWindowLabel,
      countdownLabel: null,
      minutesUntilStart: 0,
      nightNote: schedule.nightNote,
    };
  }

  // Service is currently stopped:
  // Case A: Early morning before today's start (e.g. 12:35 AM – 4:29 AM)
  if (minutesOfDay < todayWindow.startMin) {
    const minutesUntilStart = todayWindow.startMin - minutesOfDay;
    const nextStartTimeLabel = formatMinutes12h(todayWindow.startMin);
    const nextStartDayName = DAY_NAMES[dayOfWeek];
    return {
      cityId: schedule.cityId,
      cityName: schedule.cityName,
      operator: schedule.operator,
      isRunning: false,
      currentDayName: DAY_NAMES[dayOfWeek],
      stoppedAtLabel: formatMinutes12h(prevWindow.endMin),
      stoppedServiceDayName: DAY_NAMES[prevDay],
      nextStartTimeLabel,
      nextStartRelativeDay: "Today",
      nextStartDayName,
      nextStartSummary: `Today (${nextStartDayName}) at ${nextStartTimeLabel} IST`,
      todayWindowLabel,
      countdownLabel: formatCountdown(minutesUntilStart),
      minutesUntilStart,
      nightNote: schedule.nightNote,
    };
  }

  // Case B: Late night after today's cutoff (e.g. 11:05 PM – 11:59 PM)
  const minutesUntilStart = 1440 - minutesOfDay + nextWindow.startMin;
  const nextStartTimeLabel = formatMinutes12h(nextWindow.startMin);
  const nextStartDayName = DAY_NAMES[nextDay];
  return {
    cityId: schedule.cityId,
    cityName: schedule.cityName,
    operator: schedule.operator,
    isRunning: false,
    currentDayName: DAY_NAMES[dayOfWeek],
    stoppedAtLabel: formatMinutes12h(todayWindow.endMin),
    stoppedServiceDayName: DAY_NAMES[dayOfWeek],
    nextStartTimeLabel,
    nextStartRelativeDay: "Tomorrow",
    nextStartDayName,
    nextStartSummary: `Tomorrow (${nextStartDayName}) at ${nextStartTimeLabel} IST`,
    todayWindowLabel,
    countdownLabel: formatCountdown(minutesUntilStart),
    minutesUntilStart,
    nightNote: schedule.nightNote,
  };
}

/** Current live IST service status for a city. */
export function getCityServiceStatus(
  cityId: string,
  now: Date = new Date(),
): CityServiceStatus | null {
  const { dayOfWeek, minutesOfDay } = getIstParts(now);
  return evaluateCityServiceAt(cityId, dayOfWeek, minutesOfDay);
}

/**
 * Evaluate service status for a scheduled "HH:MM" (24h IST) departure time
 * on the user's current IST day (used by the Trip Planner's "Schedule for later" mode).
 */
export function getCityServiceStatusForTime(
  cityId: string,
  hhmm: string,
  now: Date = new Date(),
): CityServiceStatus | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return getCityServiceStatus(cityId, now);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return getCityServiceStatus(cityId, now);
  }
  const { dayOfWeek } = getIstParts(now);
  return evaluateCityServiceAt(cityId, dayOfWeek, h * 60 + m);
}

/**
 * React hook returning the live IST service status for a city, automatically
 * ticking every 60 seconds so the banner appears/clears on schedule boundaries.
 */
export function useCityServiceStatus(cityId: string): CityServiceStatus | null {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  void tick;
  return getCityServiceStatus(cityId);
}
