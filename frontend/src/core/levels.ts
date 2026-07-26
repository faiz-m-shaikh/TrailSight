/** What the weather is like low down, halfway and at the top of a mountain, part by part of a day. */

import { DAY_MS, HOUR_MS, describeSky, extent, type Forecast, type Hour, type Sky } from "./weather.ts"; // prettier-ignore

export interface Level {
  name: string;
  /** Stands free in the wind, unlike a valley or the rim of a plateau. */
  isSummit: boolean;
  elevation: number;
  forecast: Forecast;
}

export interface LevelWeather {
  sky: Sky;
  label: string;
  /** Lowest and highest, in °C. */
  temperature: [low: number, high: number] | null;
  feelsLike: number | null;
  wind: number | null;
  gust: number | null;
  /** Centimetres of new snow, or millimetres of rain. */
  snow: number;
  rain: number;
}

export const PARTS = [
  { name: "Morning", from: 6, to: 12 },
  { name: "Afternoon", from: 12, to: 18 },
  { name: "Night", from: 18, to: 30 },
] as const;

/** Precipitation falls as snow down to about this temperature. */
const SNOW_BELOW_C = 1;
/** Fresh snow is about ten times as deep as the water in it, a little less when it is mild. */
const SNOW_CM_PER_MM = 0.8;

/** The value at a height, between the two known levels around it. */
export function speedAt(levels: { level: number; speed: number }[], height: number): number | null {
  const sorted = levels.toSorted((a, b) => a.level - b.level);
  const above = sorted.findIndex(({ level }) => level >= height);
  if (sorted.length === 0) return null;
  if (above === -1) return sorted[sorted.length - 1].speed;
  if (above === 0) return sorted[0].speed;
  const [low, high] = [sorted[above - 1], sorted[above]];
  const share = (height - low.level) / (high.level - low.level);
  return low.speed + share * (high.speed - low.speed);
}

const sum = (values: (number | null)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0);

/** The weather at one level in one part of a day. A summit gets the wind of the open air. */
export function weatherIn(hours: Hour[], isSummit: boolean): LevelWeather | null {
  if (hours.length === 0) return null;
  const isSnow = (hour: Hour) => (hour.temperature ?? 10) < SNOW_BELOW_C;
  const wet = hours.reduce((a, b) => ((b.code ?? 0) > (a.code ?? 0) ? b : a));
  const { sky, label } = describeSky(wet.code);
  const falls = sky === "rain" || sky === "snow";
  const winds = hours.map(({ wind, openWind }) => (isSummit ? Math.max(wind ?? 0, openWind ?? 0) : wind)); // prettier-ignore
  return {
    // The weather code belongs to the valley, where the same cloud may only bring rain.
    sky: falls ? (isSnow(wet) ? "snow" : "rain") : sky,
    label: falls ? (isSnow(wet) ? "Snow" : "Rain") : label,
    temperature: extent(hours.map((hour) => hour.temperature)),
    feelsLike: extent(hours.map((hour) => hour.feelsLike))?.[0] ?? null,
    wind: extent(winds)?.[1] ?? null,
    gust: extent([...winds, ...hours.map((hour) => hour.gust)])?.[1] ?? null,
    snow: sum(hours.filter(isSnow).map((hour) => hour.rain)) * SNOW_CM_PER_MM,
    rain: sum(hours.filter((hour) => !isSnow(hour)).map((hour) => hour.rain)),
  };
}

/** The hours of one part of a calendar day, in the local time of the place. */
export function hoursOfPart(
  { hours, utcOffsetSeconds }: Forecast,
  date: string,
  { from, to }: (typeof PARTS)[number],
): Hour[] {
  const midnight = Date.parse(`${date}T00:00:00Z`) - utcOffsetSeconds * 1000;
  return hours.filter(
    ({ time }) => time >= midnight + from * HOUR_MS && time < midnight + to * HOUR_MS,
  );
}

/** Lowest and highest freezing level on a day, in metres. */
export function freezingLevel({ hours, utcOffsetSeconds }: Forecast, date: string) {
  const midnight = Date.parse(`${date}T00:00:00Z`) - utcOffsetSeconds * 1000;
  const day = hours.filter(({ time }) => time >= midnight && time < midnight + DAY_MS);
  return extent(day.map((hour) => hour.freezing));
}

/** Less difference than this and the levels would say the same three times. */
export const WORTHWHILE_RISE_M = 250;

/** The forecast of a summit, where the wind near the ground is that of the open air. */
export const onSummit = (forecast: Forecast): Forecast => ({
  ...forecast,
  hours: forecast.hours.map((hour) => ({
    ...hour,
    wind: extent([hour.wind, hour.openWind])?.[1] ?? null,
    gust: extent([hour.gust, hour.openWind])?.[1] ?? null,
  })),
});
