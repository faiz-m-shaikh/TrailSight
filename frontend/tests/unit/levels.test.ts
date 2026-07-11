import { expect, it } from "vitest";

import { PARTS, freezingLevel, hoursOfPart, onSummit, speedAt, weatherIn } from "@/core/levels";
import type { Forecast, Hour } from "@/core/weather";

const HOUR = 3_600_000;
const MIDNIGHT = Date.parse("2026-07-01T00:00:00Z") + 7 * HOUR;

const hour = (at: number, values: Partial<Hour>): Hour => ({
  time: MIDNIGHT + at * HOUR,
  temperature: 10, feelsLike: 8, rain: 0, rainChance: 0, snow: 0, code: 1, cloud: 10,
  humidity: 50, wind: 10, windFrom: 270, gust: 20, visibility: 20_000, uv: 3, freezing: 3000,
  openWind: 40, ...values,
}); // prettier-ignore

const forecast = (hours: Hour[]): Forecast => ({
  timezone: "America/Los_Angeles", utcOffsetSeconds: -7 * 3600, elevation: 0, fetchedAt: 0, hours, days: [],
}); // prettier-ignore

it("reads the wind between two heights", () => {
  const levels = [
    { level: 3000, speed: 60 },
    { level: 1000, speed: 20 },
  ];
  expect(speedAt(levels, 2000)).toBe(40);
  expect(speedAt(levels, 500)).toBe(20);
  expect(speedAt(levels, 5000)).toBe(60);
  expect(speedAt([], 2000)).toBeNull();
});

it("turns the rain of the valley into snow where it is cold", () => {
  const wet = { rain: 5, code: 63 };
  expect(weatherIn([hour(8, { ...wet, temperature: 9 })], false)).toMatchObject({ sky: "rain", rain: 5, snow: 0 }); // prettier-ignore
  expect(weatherIn([hour(8, { ...wet, temperature: -4 })], true)).toMatchObject({ sky: "snow", rain: 0, snow: 4 }); // prettier-ignore
});

it("gives only the summit the wind of the open air", () => {
  const hours = [hour(8, { wind: 12, openWind: 70 })];
  expect(weatherIn(hours, true)?.wind).toBe(70);
  expect(weatherIn(hours, false)?.wind).toBe(12);
  expect(onSummit(forecast(hours)).hours[0]).toMatchObject({ wind: 70, gust: 70 });
});

it("splits the day in the local time of the place", () => {
  const day = forecast(Array.from({ length: 36 }, (_, at) => hour(at, {})));
  const [morning, , night] = PARTS.map((part) => hoursOfPart(day, "2026-07-01", part));
  expect(morning.map(({ time }) => (time - MIDNIGHT) / HOUR)).toEqual([6, 7, 8, 9, 10, 11]);
  expect(night).toHaveLength(12);
});

it("finds the range of the freezing level", () => {
  const day = forecast([hour(3, { freezing: 1800 }), hour(14, { freezing: 3100 }), hour(30, { freezing: 100 })]); // prettier-ignore
  expect(freezingLevel(day, "2026-07-01")).toEqual([1800, 3100]);
});
