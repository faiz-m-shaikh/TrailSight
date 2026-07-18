import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { scoreHour } from "@/core/aurora";
import { parseGpx, toGpx } from "@/core/gpx";
import { assess } from "@/core/suitability";
import { assembleTrails } from "@/core/trail";
import { rainProbability } from "@/core/trust";
import { Clock } from "@/map/clock";

const load = (name: string) => JSON.parse(readFileSync(`../contracts/${name}.json`, "utf8"));
const n = (v: unknown) => (v ?? null) as number | null;

it("matches the Python hiking model", () => {
  for (const { hours, score, warnings } of load("hiking")) {
    const result = assess(
      hours.map((h: Record<string, unknown>) => ({
        time: Date.parse(h.time as string),
        temperature: n(h.temperature_c),
        feelsLike: n(h.apparent_temperature_c),
        rain: n(h.precipitation_mm),
        rainChance: n(h.precipitation_probability_pct),
        snow: n(h.snowfall_cm),
        code: n(h.weather_code),
        cloud: n(h.cloud_cover_pct),
        humidity: null,
        wind: n(h.wind_speed_kmh),
        windFrom: null,
        gust: n(h.wind_gust_kmh),
        visibility: n(h.visibility_m),
        uv: n(h.uv_index),
      })),
    )!;
    expect(Math.abs(result.score - score)).toBeLessThanOrEqual(1);
    expect(result.hazards.map((x) => x.code)).toEqual(warnings);
  }
});
it("matches the Python aurora and rain models", () => {
  for (const c of load("aurora")) {
    const hour = scoreHour(
      c,
      { time: 0, sun: c.sun, moon: c.moon, moonLit: c.moonLit, cloud: c.cloud },
      [{ time: 0, kp: c.kp, predicted: true }],
      null,
    );
    expect(Math.abs(hour!.index - c.index)).toBeLessThanOrEqual(1);
  }
  for (const c of load("trust")) expect(rainProbability(c)).toBeCloseTo(c.expected, 3);
});
it("joins touching ways into one trail and round-trips GPX", () => {
  const way = (id: number, line: [number, number][]) => ({ id, name: "Ridge", line, tags: {} });
  const trails = assembleTrails([
    way(2, [
      [0, 1],
      [0, 2],
    ]),
    way(1, [
      [0, 0],
      [0, 1],
    ]),
    way(9, [
      [5, 5],
      [5, 6],
    ]),
  ]);
  expect(trails.map((t) => t.id).sort()).toEqual(["w1", "w9"]);
  const gpx = toGpx({
    name: "A & <B>",
    description: "",
    waypoints: [{ name: "Lunch & view", symbol: "Flag, Blue", position: [1, 2], elevation: 3 }],
    segments: [
      [
        { position: [1, 2], elevation: 3 },
        { position: [2, 3], elevation: null },
      ],
    ],
  });
  expect(gpx).toContain("<ele>3.0</ele><name>Lunch &amp; view</name>");
  expect(gpx).toMatch(/<desc>For planning only, not for navigation/);
  expect(parseGpx(gpx)).toEqual({
    name: "A & <B>",
    points: [{ name: "Lunch & view", position: [1, 2] }],
    lines: [
      [
        [1, 2],
        [2, 3],
      ],
    ],
  });
});
it("holds playback until data is ready", () => {
  const clock = new Clock(0, { start: 0, end: 1e9 });
  clock.waitFor(() => false);
  clock.play(0);
  clock.tick(50, 0);
  expect(clock.getState()).toMatchObject({ time: 0, waiting: true });
  clock.waitFor(null);
  clock.tick(50, 0);
  expect(clock.getState().time).toBeGreaterThan(0);
});
