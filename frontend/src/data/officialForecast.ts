/** The written forecast of the National Weather Service. United States only. */

import { z } from "zod";

import type { Coordinates } from "@/core/geo";
import { HOUR_MS, type Forecast } from "@/core/weather";
import { getJson } from "./http";
import { inUnitedStates } from "./safety";

const POINTS_URL = "https://api.weather.gov/points";
const PAGE_URL = "https://forecast.weather.gov/MapClick.php";
const SOURCE = "The National Weather Service";
const MONTH_MS = 30 * 86_400_000;

const pointSchema = z.object({
  properties: z.object({
    forecast: z.string().startsWith("https://api.weather.gov/"),
    forecastGridData: z.string().startsWith("https://api.weather.gov/"),
  }),
});
const forecastSchema = z.object({
  properties: z.object({
    updateTime: z.string(),
    elevation: z.object({ value: z.number() }),
    periods: z.array(
      z.object({
        name: z.string(),
        startTime: z.string(),
        endTime: z.string(),
        isDaytime: z.boolean(),
        detailedForecast: z.string(),
      }),
    ),
  }),
});

export interface OfficialForecast {
  updated: number;
  /** Average height of the area it is for, in metres. */
  elevation: number;
  page: string;
  periods: { name: string; date: string; isDaytime: boolean; text: string }[];
}

const findPoint = ({ latitude, longitude }: Coordinates, signal?: AbortSignal) =>
  getJson(`${POINTS_URL}/${latitude.toFixed(4)},${longitude.toFixed(4)}`, pointSchema, {
    source: SOURCE, signal, keepMs: MONTH_MS,
  }); // prettier-ignore

const seriesSchema = z.object({
  values: z.array(z.object({ validTime: z.string(), value: z.number().nullable() })).default([]),
});
const gridSchema = z.object({
  properties: z.object({ windSpeed: seriesSchema, windGust: seriesSchema }),
});

/** Values that each hold for a while, such as "2026-12-29T18:00:00+00:00/PT3H", hour by hour. */
export function byHour({ values }: z.infer<typeof seriesSchema>): Map<number, number> {
  const hours = new Map<number, number>();
  for (const { validTime, value } of values) {
    const [start, length] = validTime.split("/");
    const [, days = 0, rest = 0] = /^P(?:(\d+)D)?(?:T(\d+)H)?/.exec(length) ?? [];
    if (value === null) continue;
    for (let hour = 0; hour < Number(days) * 24 + Number(rest); hour++) {
      hours.set(Date.parse(start) + hour * HOUR_MS, value);
    }
  }
  return hours;
}

const highest = (a: number | null, b: number | undefined) =>
  a === null ? (b ?? null) : Math.max(a, b ?? a);

export async function fetchOfficialForecast(
  at: Coordinates,
  signal?: AbortSignal,
): Promise<OfficialForecast | null> {
  if (!inUnitedStates(at)) return null;
  const point = await findPoint(at, signal);
  const { properties } = await getJson(point.properties.forecast, forecastSchema, {
    source: SOURCE, signal, retries: 2, keepMs: 10 * 60_000,
  }); // prettier-ignore
  return {
    updated: Date.parse(properties.updateTime),
    elevation: properties.elevation.value,
    page: `${PAGE_URL}?lat=${at.latitude.toFixed(4)}&lon=${at.longitude.toFixed(4)}`,
    periods: properties.periods.map((period) => ({
      name: period.name,
      // Times come with the local offset, so the first part is the local date.
      date: period.startTime.slice(0, 10),
      isDaytime: period.isDaytime,
      text: period.detailedForecast,
    })),
  };
}
