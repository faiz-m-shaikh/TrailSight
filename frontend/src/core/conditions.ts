/** What it looks like outside at one moment, eased between forecast hours. */

import { HOUR_MS } from "./weather.ts";

export interface Conditions {
  time: number;
  temperature: number | null;
  /** Shares of the sky covered, in percent. */
  cloud: number;
  lowCloud: number;
  highCloud: number;
  /** Millimetres an hour. */
  rain: number;
  /** Centimetres an hour. */
  snowfall: number;
  /** Centimetres on the ground. */
  snowDepth: number;
  /** Metres. */
  visibility: number;
  /** Kilometres an hour. */
  wind: number;
  windFrom: number;
  code: number | null;
}

export interface ConditionSeries {
  timezone: string;
  utcOffsetSeconds: number;
  hours: Conditions[];
}

const EASED = [
  "cloud", "lowCloud", "highCloud", "rain", "snowfall", "snowDepth", "visibility", "wind",
] as const; // prettier-ignore

export function conditionsAt({ hours }: ConditionSeries, time: number): Conditions | null {
  const index = hours.findIndex((hour) => hour.time <= time && time < hour.time + HOUR_MS);
  if (index === -1) return null;
  const [from, to] = [hours[index], hours[index + 1] ?? hours[index]];
  const share = (time - from.time) / HOUR_MS;
  const eased = Object.fromEntries(
    EASED.map((key) => [key, from[key] + (to[key] - from[key]) * share]),
  ) as Pick<Conditions, (typeof EASED)[number]>;
  const temperature =
    from.temperature === null || to.temperature === null
      ? from.temperature
      : from.temperature + (to.temperature - from.temperature) * share;
  return { ...from, ...eased, temperature, time };
}
