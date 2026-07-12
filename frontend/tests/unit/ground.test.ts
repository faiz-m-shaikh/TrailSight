import { describe, expect, it } from "vitest";

import { groundOn, type GroundSeries } from "@/core/ground";
import type { Line } from "@/core/geo";
import { createTrail, describeOwn, shapeOf } from "@/core/trail";

const HOUR = 3_600_000;
const MORNING = Date.UTC(2026, 9, 10, 12);

const place = (
  elevation: number,
  { snow = 0, rain = 0, temperature = [8, 14] }: { snow?: number; rain?: number; temperature?: [number, number] } = {},
): GroundSeries => ({
  elevation,
  hours: Array.from({ length: 96 }, (_, i) => ({
    time: MORNING - (95 - i) * HOUR,
    snowDepth: snow,
    rain,
    temperature: i % 24 < 12 ? temperature[0] : temperature[1],
  })),
}); // prettier-ignore

describe("the state of the ground", () => {
  const title = (...places: GroundSeries[]) => groundOn(places, MORNING)?.title;

  it("tells dry, damp and muddy apart by the rain before", () => {
    expect(title(place(500), place(900))).toBe("Mostly dry ground");
    expect(title(place(500, { rain: 0.1 }), place(900))).toBe("Damp ground");
    expect(title(place(500, { rain: 0.5 }), place(900))).toBe("Muddy ground likely");
  });

  it("knows when only the top is under snow", () => {
    expect(title(place(500), place(2500, { snow: 12 }))).toBe("Snow likely higher up");
    expect(title(place(500, { snow: 8 }), place(2500, { snow: 12 }))).toBe(
      "Snow on the trail likely",
    );
    expect(title(place(500), place(2500, { snow: 60 }))).toBe("Deep snow likely");
  });

  it("warns of ice when wet ground freezes", () => {
    const wetAndCold = { rain: 0.3, temperature: [-5, 4] as [number, number] };
    expect(title(place(500, wetAndCold), place(900, wetAndCold))).toBe("Icy patches likely");
  });

  it("only counts rain from before the start", () => {
    const later = place(500, { rain: 2 });
    expect(groundOn([later], MORNING - 200 * HOUR)).toBeNull();
  });
});

describe("a route of one's own", () => {
  const east = (from: number, to: number, latitude: number): Line =>
    Array.from({ length: 11 }, (_, i) => [from + ((to - from) * i) / 10, latitude]);
  const route = createTrail("gpx-drawn-1", "My route", [east(-71.7, -71.68, 44.1)], []);

  it("is walked as drawn, not there and back", () => {
    expect(shapeOf(route, route.lines[0])).toBe("oneway");
    expect(shapeOf({ id: "w1" }, route.lines[0])).toBe("return");
  });

  it("takes its facts from the paths below it, and only from those", () => {
    const way = (id: number, name: string, line: Line, tags = {}) => ({ id, name, line, tags });
    const described = describeOwn(route, [
      way(1, "Second Trail", east(-71.69, -71.68, 44.1), { sac_scale: "demanding_mountain_hiking" }),
      way(2, "First Trail", east(-71.7, -71.69, 44.1), { sac_scale: "hiking", dog: "leashed" }),
      way(3, "Elsewhere", east(-71.7, -71.68, 44.11), { dog: "no" }),
    ]); // prettier-ignore
    expect(described.follows).toEqual(["First Trail", "Second Trail"]);
    expect(described.facts).toMatchObject({ difficulty: "hard", dogs: "leashed" });
    expect(described.lines).toBe(route.lines);
  });
});
