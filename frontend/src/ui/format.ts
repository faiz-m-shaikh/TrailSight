import type { Units } from "@/state/settings";

const known = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined;
type Maybe = number | null | undefined;

export const temperature = (celsius: Maybe, units: Units) =>
  known(celsius) ? `${Math.round(units === "metric" ? celsius : celsius * 1.8 + 32) + 0}°` : "–";
export const speed = (kmh: Maybe, units: Units) =>
  known(kmh)
    ? units === "metric"
      ? `${Math.round(kmh)} km/h`
      : `${Math.round(kmh / 1.609)} mph`
    : "–";
/** Tenths of a mile say too little about shorter distances. */
const SHORT_M = 300;
export const length = (meters: Maybe, units: Units) => {
  if (!known(meters)) return "–";
  if (units === "imperial") {
    return meters < SHORT_M
      ? `${Math.round(meters / 0.3048 / 50) * 50} ft`
      : `${(meters / 1609.344).toFixed(1)} mi`;
  }
  return meters < 950 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
};
export const height = (meters: Maybe, units: Units) =>
  known(meters)
    ? units === "metric"
      ? `${Math.round(meters).toLocaleString("en")} m`
      : `${Math.round(meters / 0.3048).toLocaleString("en")} ft`
    : "–";
export const percent = (value: Maybe) => (known(value) ? `${Math.round(value)}%` : "–");
/** 7:21 AM or 07:21, as people write it where the browser is set up. */
const uses12Hours = (): boolean =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? false;
const time12 = (time: number, minutes: boolean, timeZone?: string) =>
  new Date(time).toLocaleTimeString("en-US", {
    hour: "numeric", ...(minutes && { minute: "2-digit" }), hour12: true, timeZone,
  }); // prettier-ignore
export const clock = (time: Maybe, timeZone?: string) => {
  if (!known(time)) return "–";
  if (uses12Hours()) return time12(time, true, timeZone);
  return new Date(time).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
};
/** A full hour in as little room as possible: 9 PM or 21. */
export const hour = (time: number, timeZone?: string) =>
  uses12Hours()
    ? time12(time, false, timeZone)
    : new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", timeZone });
/** Advice is written with metric limits, which are converted for whoever thinks in miles. */
export const inUnits = (text: string, units: Units): string =>
  units === "metric"
    ? text
    : text
        .replace(/(-?\d+) °C/g, (_, celsius) => `${Math.round(Number(celsius) * 1.8 + 32)} °F`)
        .replace(/(\d+) km\/h/g, (_, kmh) => `${Math.round(Number(kmh) / 1.609)} mph`)
        .replace(/(\d+) km\b/g, (_, km) => `${(Number(km) / 1.609).toFixed(1)} miles`);
export const duration = (hours: number) => {
  const minutes = Math.round((hours * 60) / 5) * 5;
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};
export const dayTime = (time: number, timeZone?: string) =>
  `${new Date(time).toLocaleDateString("en-GB", { weekday: "short", timeZone })} ${clock(time, timeZone)}`;
export const rain = (mm: number, units: Units) =>
  units === "metric" ? `${mm.toFixed(1)} mm` : `${(mm / 25.4).toFixed(2)} in`;
export const depth = (cm: number, units: Units) =>
  units === "metric" ? `${Math.round(cm)} cm` : `${Math.round(cm / 2.54)} in`;
/** Hikers carry litres everywhere, but spell them differently. */
export const litres = (value: number, units: Units) =>
  `${value} ${units === "metric" ? "litre" : "liter"}${value === 1 ? "" : "s"}`;
const POINTS = [
  "north",
  "north-east",
  "east",
  "south-east",
  "south",
  "south-west",
  "west",
  "north-west",
];
export const compass = (degrees: number) =>
  POINTS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
