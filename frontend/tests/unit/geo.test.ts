import { expect, it } from "vitest";

import { nearestPoint, parseCoordinates } from "@/core/geo";

it.each([
  ["46.02, 7.75", 46.02, 7.75],
  ["46.02 -121.7", 46.02, -121.7],
  ["36.27° N, 112.95° W", 36.27, -112.95],
  ["46°1'12\"N 7°45'0\"E", 46.02, 7.75],
])("reads the coordinates %s", (text, latitude, longitude) => {
  const found = parseCoordinates(text)!;
  expect(found.latitude).toBeCloseTo(latitude, 4);
  expect(found.longitude).toBeCloseTo(longitude, 4);
});

it.each(["Half Dome", "Highway 12", "10 20", "95.5, 10.2", "The Wave, Arizona"])(
  "does not take %s for coordinates",
  (text) => expect(parseCoordinates(text)).toBeNull(),
);

it("finds the closest point on any line", () => {
  const point = nearestPoint(
    [0.5, 0.1],
    [
      [[0, 0], [1, 0]],
      [[0, 5], [1, 5]],
    ],
  ); // prettier-ignore
  expect(point![0]).toBeCloseTo(0.5);
  expect(point![1]).toBeCloseTo(0);
});
