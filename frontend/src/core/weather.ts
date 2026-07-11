/** Forecast data in metric units. Null means the source had no value. */

export interface Hour {
  time: number;
  temperature: number | null;
  feelsLike: number | null;
  rain: number | null;
  rainChance: number | null;
  snow: number | null;
  code: number | null;
  cloud: number | null;
  humidity: number | null;
  wind: number | null;
  windFrom: number | null;
  gust: number | null;
  visibility: number | null;
  uv: number | null;
  /** Height above which it freezes, in metres. */
  freezing: number | null;
  /** Wind of the open air at the height of the place, which is what a bare summit gets. */
  openWind: number | null;
}

export interface Day {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  low: number | null;
  high: number | null;
  rain: number | null;
  rainChance: number | null;
  snow: number | null;
  gust: number | null;
  code: number | null;
  /** Null in polar day or night. */
  sunrise: number | null;
  sunset: number | null;
}

export interface Forecast {
  timezone: string;
  utcOffsetSeconds: number;
  elevation: number | null;
  fetchedAt: number;
  hours: Hour[];
  days: Day[];
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export type Sky = "clear" | "partly" | "cloud" | "fog" | "rain" | "snow" | "storm";

const SKIES: [codes: number[], sky: Sky, label: string][] = [
  [[0], "clear", "Clear"],
  [[1], "clear", "Mostly clear"],
  [[2], "partly", "Partly cloudy"],
  [[3], "cloud", "Overcast"],
  [[45, 48], "fog", "Fog"],
  [[51, 53, 55], "rain", "Drizzle"],
  [[56, 57, 66, 67], "rain", "Freezing rain"],
  [[61, 63, 65], "rain", "Rain"],
  [[71, 73, 75, 77], "snow", "Snow"],
  [[80, 81, 82], "rain", "Showers"],
  [[85, 86], "snow", "Snow showers"],
  [[95, 96, 99], "storm", "Thunderstorm"],
];

export function describeSky(code: number | null): { sky: Sky; label: string } {
  const match = SKIES.find(([codes]) => codes.includes(code ?? -1));
  return match ? { sky: match[1], label: match[2] } : { sky: "cloud", label: "No data" };
}

export function hoursBetween(hours: Hour[], start: number, end: number): Hour[] {
  return hours.filter((hour) => hour.time >= start && hour.time < end);
}

export function hourAt(hours: Hour[], time: number): Hour | null {
  return hours.find((hour) => hour.time <= time && time < hour.time + HOUR_MS) ?? null;
}

export function extent(values: (number | null)[]): [low: number, high: number] | null {
  const known = values.filter((value) => value !== null);
  return known.length > 0 ? [Math.min(...known), Math.max(...known)] : null;
}

/** The least favourable value of each field across several places, hour by hour. */
export function worstOf(places: Hour[][]): Hour[] {
  return places[0].map((_, index) => {
    const hours = places.map((place) => place[index]);
    const high = (key: keyof Hour) => extent(hours.map((hour) => hour[key]))?.[1] ?? null;
    const low = (key: keyof Hour) => extent(hours.map((hour) => hour[key]))?.[0] ?? null;
    const comfort = (hour: Hour) => Math.abs((hour.feelsLike ?? 15) - 15);
    const harshest = hours.reduce((a, b) => (comfort(b) > comfort(a) ? b : a));
    return {
      ...hours[0],
      temperature: harshest.temperature,
      feelsLike: harshest.feelsLike,
      rain: high("rain"),
      rainChance: high("rainChance"),
      snow: high("snow"),
      code: high("code"),
      cloud: high("cloud"),
      wind: high("wind"),
      gust: high("gust"),
      uv: high("uv"),
      visibility: low("visibility"),
      freezing: low("freezing"),
      openWind: high("openWind"),
    };
  });
}
