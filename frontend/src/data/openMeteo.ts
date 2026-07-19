/** Open-Meteo: weather forecast and air quality for any point. */

import { z } from "zod";

import type { Coordinates } from "@/core/geo";
import { speedAt } from "@/core/levels";
import type { GroundSeries } from "@/core/ground";
import type { Day, Forecast, Hour } from "@/core/weather";
import { SourceError, getJson } from "./http";

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const SOURCE = "Open-Meteo";
const FORECAST_DAYS = 7;

const HOURLY = {
  temperature: "temperature_2m",
  feelsLike: "apparent_temperature",
  rain: "precipitation",
  rainChance: "precipitation_probability",
  snow: "snowfall",
  code: "weather_code",
  cloud: "cloud_cover",
  humidity: "relative_humidity_2m",
  wind: "wind_speed_10m",
  windFrom: "wind_direction_10m",
  gust: "wind_gusts_10m",
  visibility: "visibility",
  uv: "uv_index",
  freezing: "freezing_level_height",
} as const satisfies Record<Exclude<keyof Hour, "time" | "openWind">, string>;

/** Wind is forecast at levels of pressure, each at a height that changes with the weather. */
const PRESSURES = [900, 850, 800, 700, 600, 500];
const ALOFT = Object.fromEntries(
  PRESSURES.flatMap((hPa) => [
    [`speed${hPa}`, `wind_speed_${hPa}hPa`],
    [`height${hPa}`, `geopotential_height_${hPa}hPa`],
  ]),
);

const DAILY = {
  low: "temperature_2m_min",
  high: "temperature_2m_max",
  rain: "precipitation_sum",
  rainChance: "precipitation_probability_max",
  snow: "snowfall_sum",
  gust: "wind_gusts_10m_max",
  code: "weather_code",
} as const satisfies Partial<Record<keyof Day, string>>;

const column = z.array(z.number().nullable());
const columns = <K extends string>(names: Record<string, K>) =>
  z.object(Object.fromEntries(Object.values(names).map((name) => [name, column]))) as z.ZodObject<
    Record<K, typeof column>
  >;

const locationSchema = z.object({
  timezone: z.string(),
  utc_offset_seconds: z.number(),
  elevation: z.number().optional(),
  hourly: columns(HOURLY)
    .extend({ time: z.array(z.number()) })
    .catchall(column),
  daily: columns(DAILY).extend({ time: z.array(z.number()), sunrise: column, sunset: column }),
});
// One location comes back as an object, several as an array.
const responseSchema = z.union([z.array(locationSchema), locationSchema.transform((one) => [one])]);

export interface ForecastPoint extends Coordinates {
  /** Adjusts temperature to the real height of the point. */
  elevation?: number;
}

export async function fetchForecasts(
  points: ForecastPoint[],
  signal?: AbortSignal,
): Promise<Forecast[]> {
  const query = new URLSearchParams({
    latitude: points.map((p) => p.latitude.toFixed(3)).join(),
    longitude: points.map((p) => p.longitude.toFixed(3)).join(),
    hourly: [...Object.values(HOURLY), ...Object.values(ALOFT)].join(),
    daily: [...Object.values(DAILY), "sunrise", "sunset"].join(),
    timezone: "auto",
    timeformat: "unixtime",
    forecast_days: String(FORECAST_DAYS),
  });
  if (points.every((p) => p.elevation !== undefined)) {
    query.set("elevation", points.map((p) => p.elevation!.toFixed(0)).join());
  }
  const locations = await getJson(`${FORECAST_URL}?${query}`, responseSchema, {
    source: SOURCE,
    signal,
    // The kept copy is also what someone sees without a signal.
    keepMs: 10 * 60_000,
  });
  if (locations.length !== points.length) {
    throw new SourceError(SOURCE, "answered for the wrong number of places.");
  }
  return locations.map((location, index) => toForecast(location, points[index].elevation ?? null));
}

const todaySchema = z.object({
  daily: z.object({ weather_code: column, temperature_2m_max: column }),
});

/** Only the sky and the high of today, for many places at once. */
export async function fetchToday(
  points: Coordinates[],
  signal?: AbortSignal,
): Promise<{ code: number | null; high: number | null }[]> {
  const query = new URLSearchParams({
    latitude: points.map((p) => p.latitude.toFixed(2)).join(),
    longitude: points.map((p) => p.longitude.toFixed(2)).join(),
    daily: "weather_code,temperature_2m_max",
    timezone: "auto",
    forecast_days: "1",
  });
  const schema = z.union([z.array(todaySchema), todaySchema.transform((one) => [one])]);
  const places = await getJson(`${FORECAST_URL}?${query}`, schema, {
    source: SOURCE, signal, keepMs: 30 * 60_000,
  }); // prettier-ignore
  return places.map(({ daily }) => ({
    code: daily.weather_code[0] ?? null,
    high: daily.temperature_2m_max[0] ?? null,
  }));
}

function toForecast(location: z.infer<typeof locationSchema>, height: number | null): Forecast {
  const { hourly, daily, utc_offset_seconds: offset } = location;
  const pick = <T>(names: T, source: Record<string, (number | null)[]>, index: number) =>
    Object.fromEntries(
      Object.entries(names as Record<string, string>).map(([ours, theirs]) => [
        ours,
        source[theirs][index],
      ]),
    );
  return {
    timezone: location.timezone,
    utcOffsetSeconds: offset,
    elevation: location.elevation ?? null,
    fetchedAt: Date.now(),
    hours: hourly.time.map(
      (time, index) =>
        ({
          time: time * 1000,
          ...pick(HOURLY, hourly, index),
          openWind: height === null ? null : windAt(height, hourly, index),
        }) as Hour,
    ),
    days: daily.time.map((time, index) => {
      // Zero is how the API reports a sunrise or sunset that does not happen.
      const event = (seconds: number | null) => (seconds ? seconds * 1000 : null);
      return {
        date: new Date((time + offset) * 1000).toISOString().slice(0, 10),
        ...pick(DAILY, daily, index),
        sunrise: event(daily.sunrise[index]),
        sunset: event(daily.sunset[index]),
      } as Day;
    }),
  };
}

/** Reads the wind off between the two levels around a height. */
function windAt(
  height: number,
  hourly: Record<string, (number | null)[]>,
  index: number,
): number | null {
  const levels = PRESSURES.flatMap((hPa) => {
    const [speed, level] = [ALOFT[`speed${hPa}`], ALOFT[`height${hPa}`]].map((name) => hourly[name]?.[index] ?? null); // prettier-ignore
    return speed === null || level === null ? [] : [{ speed, level }];
  });
  return speedAt(levels, height);
}

const PAST_DAYS = 4;
const groundSchema = z.object({
  elevation: z.number(),
  hourly: z.object({
    time: z.array(z.number()),
    snow_depth: column,
    rain: column,
    showers: column,
    temperature_2m: column,
  }),
});
const groundsSchema = z.union([z.array(groundSchema), groundSchema.transform((one) => [one])]);

/** Snow on the ground and recent rain, from a few days ago to the end of the forecast. */
export async function fetchGround(
  points: Required<ForecastPoint>[],
  signal?: AbortSignal,
): Promise<GroundSeries[]> {
  const query = new URLSearchParams({
    latitude: points.map((p) => p.latitude.toFixed(3)).join(),
    longitude: points.map((p) => p.longitude.toFixed(3)).join(),
    elevation: points.map((p) => p.elevation.toFixed(0)).join(),
    hourly: "snow_depth,rain,showers,temperature_2m",
    timeformat: "unixtime",
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
  });
  const places = await getJson(`${FORECAST_URL}?${query}`, groundsSchema, {
    source: SOURCE,
    signal,
    keepMs: 60 * 60_000,
  });
  return places.map(({ hourly }, index) => ({
    elevation: points[index].elevation,
    hours: hourly.time.map((time, i) => ({
      time: time * 1000,
      snowDepth: hourly.snow_depth[i] === null ? null : hourly.snow_depth[i]! * 100,
      rain: (hourly.rain[i] ?? 0) + (hourly.showers[i] ?? 0),
      temperature: hourly.temperature_2m[i],
    })),
  }));
}

export interface AirQuality {
  hours: { time: number; aqi: number | null }[];
}

const airSchema = z.object({ hourly: z.object({ time: z.array(z.number()), us_aqi: column }) });

export async function fetchAirQuality(at: Coordinates, signal?: AbortSignal): Promise<AirQuality> {
  const query = new URLSearchParams({
    latitude: at.latitude.toFixed(2),
    longitude: at.longitude.toFixed(2),
    hourly: "us_aqi",
    timeformat: "unixtime",
    forecast_days: "5",
  });
  const { hourly } = await getJson(`${AIR_URL}?${query}`, airSchema, { source: SOURCE, signal });
  return {
    hours: hourly.time.map((time, i) => ({ time: time * 1000, aqi: hourly.us_aqi[i] })),
  };
}
