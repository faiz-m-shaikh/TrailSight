import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { thereAndBack } from "@/core/hike";
import { makePlan } from "@/core/plan";
import { worstOf, type Day, type Forecast, type Hour } from "@/core/weather";
import { Answer } from "@/ui/Answer";
import type { Hike } from "@/ui/useHike";

const at = (time: string) => Date.parse(`2026-06-20T${time}:00Z`);
const CLEAR = { temperature: 15, feelsLike: 15, rain: 0, rainChance: 0, code: 0, cloud: 10, wind: 5, gust: 10, visibility: 20_000, uv: 4 }; // prettier-ignore
const RAIN = { rain: 4, rainChance: 90, code: 63 };
const STORM = { rain: 5, rainChance: 80, code: 95 };

const forecast = (change: (hour: number) => Partial<Hour> = () => ({})) =>
  ({
    timezone: "UTC",
    utcOffsetSeconds: 0,
    hours: Array.from({ length: 24 }, (_, i) => ({ time: at("00:00") + i * 3_600_000, ...CLEAR, ...change(i) })),
    days: [{ date: "2026-06-20", sunrise: at("06:00"), sunset: at("19:00") }],
  }) as Forecast; // prettier-ignore

// Five kilometres out and back on level ground, at five an hour without breaks: two hours.
const profile = thereAndBack([
  { along: 0, elevation: 100, position: [0, 0] },
  { along: 5000, elevation: 100, position: [0, 0.045] },
]);

function plan({ valley = forecast(), summit = forecast(), now = "00:00", start = null as string | null, day = {} as Partial<Day> } = {}) {
  return makePlan({
    profile,
    pace: { speed: 5, rest: 0, stop: 0 },
    points: [{ along: 0, forecast: valley }, { along: 5000, forecast: summit }],
    worst: worstOf([valley.hours, summit.hours]),
    day: { ...valley.days[0], ...day },
    start: start === null ? null : at(start),
    now: at(now),
  });
} // prettier-ignore

describe("the plan for a day", () => {
  it("waits for the rain to pass and is down before a storm on the summit", () => {
    const valley = forecast((hour) => (hour < 10 ? RAIN : {}));
    const summit = forecast((hour) => (hour >= 12 ? STORM : {}));
    expect(plan({ valley, summit })).toMatchObject({
      start: at("10:00"),
      finish: at("12:00"),
      suitability: { verdict: "good" },
    });
  });

  it("suggests no start that would end in the dark", () => {
    expect(plan({ now: "16:15" })?.finish).toBe(at("18:15"));
    expect(plan({ now: "17:50" })).toBeNull();
  });

  it("warns when a chosen start is too late, and says when to turn around", () => {
    expect(plan({ start: "17:30" })).toMatchObject({
      finishesAfterDark: true,
      turnAround: at("17:30"),
    });
  });

  it("keeps to waking hours where the sun does not set", () => {
    const start = plan({ day: { sunrise: null, sunset: null } })!.start;
    expect(start).toBe(at("07:00"));
  });
});

describe("the answer", () => {
  afterEach(cleanup);
  const hike = { at: { latitude: 46, longitude: 7.7 }, along: [{ along: 0, forecast: forecast() }] } as Hike; // prettier-ignore

  it("does not call a closed trail good because the sun is out", () => {
    const { rerender } = render(<Answer plan={plan()} hike={hike} hasObstacles={false} />);
    expect(screen.getByText("Good weather for it")).toBeTruthy();
    rerender(<Answer plan={plan()} hike={hike} hasObstacles />);
    expect(screen.queryByText("Good weather for it")).toBeNull();
    expect(screen.getByText("Check the conditions first")).toBeTruthy();
  });
});
