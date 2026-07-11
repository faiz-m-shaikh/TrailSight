import { describe, expect, it } from "vitest";

import {
  bestNightHour,
  bortleClass,
  bortleScale,
  faintestStar,
  nightHours,
  skyBrightness,
} from "@/core/nightSky";
import { nightAt } from "@/core/sky";

const NO_MOON = { altitude: -20, lit: 0 };

describe("darkness", () => {
  it("shows far fewer stars from a city, by moonlight and at dusk", () => {
    const dark = faintestStar(skyBrightness(21.9, -40, NO_MOON));
    expect(dark).toBeGreaterThan(6.3);
    expect(faintestStar(skyBrightness(17.8, -40, NO_MOON))).toBeLessThan(4.2);
    const moonlit = faintestStar(skyBrightness(21.9, -40, { altitude: 60, lit: 1 }));
    expect(moonlit).toBeLessThan(dark - 1.5);
    expect(faintestStar(skyBrightness(21.9, -6, NO_MOON))).toBeLessThan(1);
  });

  it("names Bortle classes", () => {
    expect([22, 21.95, 21.8, 21, 20, 17.5].map(bortleClass)).toEqual([1, 2, 3, 4, 5, 9]);
  });

  it("changes gradually from class to class", () => {
    const steps = Array.from({ length: 551 }, (_, i) => bortleScale(22 - i / 100));
    expect(steps[0]).toBe(1);
    expect(steps.every((step, i) => i === 0 || step >= steps[i - 1])).toBe(true);
    expect(Math.round(bortleScale(21))).toBe(bortleClass(21));
  });
});

it("finds the best hour of a night", () => {
  const at = { latitude: 46.02, longitude: 7.75 };
  const night = nightAt(at, Date.UTC(2026, 11, 28, 23));
  const hours = nightHours(at, night, 21.8, []);
  expect(hours.length).toBeGreaterThan(10);
  const clear = hours[5];
  const withCloud = hours.map((hour) => ({ ...hour, cloud: hour === clear ? 0 : 100 }));
  expect(bestNightHour(withCloud).time).toBe(clear.time);
});
