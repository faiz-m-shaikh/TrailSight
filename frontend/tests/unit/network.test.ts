import { describe, expect, it } from "vitest";

import { distance, lineLength, type Line, type Position } from "@/core/geo";
import { PathNetwork } from "@/core/network";
import { clip } from "@/data/paths";

/** Metres east and north of a point in the Alps. */
const at = (east: number, north: number): Position => [
  7.7 + east / (111_320 * Math.cos((46 * Math.PI) / 180)),
  46 + north / 111_320,
];
const line = (...points: [number, number][]): Line => points.map(([e, n]) => at(e, n));
const trail = (...points: [number, number][]) => ({
  line: line(...points),
  kind: "trail" as const,
});

describe("path network", () => {
  // A path that ends against the middle of another one, which has no point there.
  const network = new PathNetwork([
    trail([0, 0], [1000, 0]),
    trail([500, 0.8], [500, 400]),
    trail([3000, 0], [3500, 0]),
  ]);

  it("joins a side path to the path it touches", () => {
    const route = network.route(network.snap(at(100, 0), 20)!, network.snap(at(500, 300), 20)!)!;
    expect(lineLength(route)).toBeGreaterThan(690);
    expect(lineLength(route)).toBeLessThan(710);
  });

  it("finds no way between paths that do not meet", () => {
    expect(network.route(network.snap(at(0, 0), 20)!, network.snap(at(3200, 0), 20)!)).toBeNull();
  });

  it("only snaps within reach", () => {
    expect(network.snap(at(200, 300), 50)).toBeNull();
    expect(network.snap(at(200, 30), 50)!.distance).toBeCloseTo(30, 0);
  });

  it("offers every direction at a junction and stops at the next one", () => {
    const junction = network.snap(at(500, 0), 5)!;
    expect(network.waysFrom(junction, 60)).toHaveLength(3);
    const [back, on] = network.waysFrom(network.snap(at(300, 0), 5)!, 900);
    const ends = [back, on].map((way) => distance(at(300, 0), way.at(-1)!)).sort((a, b) => a - b);
    expect(ends[0]).toBeCloseTo(200, -1);
    expect(ends[1]).toBeCloseTo(300, -1);
  });

  it("prefers a slightly longer trail over a road", () => {
    const choice = new PathNetwork([
      { line: line([0, 0], [1000, 0]), kind: "road" },
      trail([0, 0], [500, 200], [1000, 0]),
    ]);
    const route = choice.route(choice.snap(at(-1, 0), 5)!, choice.snap(at(1001, 0), 5)!)!;
    expect(route.some(([, latitude]) => latitude > at(0, 150)[1])).toBe(true);
  });
});

describe("cutting at tile borders", () => {
  it("keeps only what lies inside, in separate parts", () => {
    const parts = clip(
      [
        { x: -50, y: 10 },
        { x: 50, y: 10 },
        { x: 50, y: -20 },
        { x: 80, y: -20 },
        { x: 80, y: 40 },
      ],
      100,
    );
    expect(parts).toEqual([
      [
        [0, 10],
        [50, 10],
        [50, 0],
      ],
      [
        [80, 0],
        [80, 40],
      ],
    ]);
  });
});
