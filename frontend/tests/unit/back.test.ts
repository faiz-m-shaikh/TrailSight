import { expect, it } from "vitest";

import { createTrail } from "@/core/trail";
import { useApp } from "@/state/app";
import { openTrail } from "@/ui/openTrail";

const line: [number, number][] = [
  [-60.88, 46.73],
  [-60.9, 46.75],
];
const trail = createTrail("w1", "Skyline Trail", [line], []);
const place = { name: "Skyline Trail", region: "", kind: "trail" as const, latitude: 46.73, longitude: -60.88 }; // prettier-ignore

it("goes back to the start from a trail that opened straight from the search", () => {
  useApp.getState().openPlace(place);
  openTrail(trail, true);
  useApp.getState().openTrail(null);
  expect(useApp.getState()).toMatchObject({ trail: null, place: null, trails: [] });
});

it("goes back to the place from a trail that was picked there", () => {
  useApp.getState().openPlace({ ...place, kind: "park" });
  openTrail(trail);
  useApp.getState().openTrail(null);
  expect(useApp.getState().place?.name).toBe("Skyline Trail");
});
