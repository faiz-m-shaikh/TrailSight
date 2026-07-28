import { beforeEach, expect, it } from "vitest";

import { createTrail } from "@/core/trail";
import { useComparison } from "@/state/comparison";
import { useSettings, type Recent } from "@/state/settings";

const HALF_DOME: Recent = { trailId: "h-half-dome", name: "Half Dome", region: "California", kind: "trail", latitude: 37.73, longitude: -119.56 }; // prettier-ignore
const STORED = "trailsight";

beforeEach(() => {
  useSettings.setState({ saved: [] });
  useComparison.getState().clear();
});

it("still has a saved hike on the next visit", async () => {
  useSettings.getState().toggleSaved(HALF_DOME);
  const kept = localStorage.getItem(STORED)!;
  useSettings.setState({ saved: [] });
  localStorage.setItem(STORED, kept);
  await useSettings.persist.rehydrate();
  expect(useSettings.getState().saved).toEqual([HALF_DOME]);
  useSettings.getState().toggleSaved(HALF_DOME);
  expect(useSettings.getState().saved).toEqual([]);
});

it("opens with the usual settings when the stored ones are broken", async () => {
  const broken = { state: { pace: { speed: 900, rest: 0, stop: 0 } }, version: 0 };
  localStorage.setItem(STORED, JSON.stringify(broken));
  await useSettings.persist.rehydrate();
  expect(useSettings.getState().pace.speed).toBeLessThan(7);
});

it("compares three trails at most and closes when none is left", () => {
  const { toggle, setOpen } = useComparison.getState();
  const trails = ["a", "b", "c", "d"].map((id) => createTrail(id, id, [[[0, 0], [0, 1]]], [])); // prettier-ignore
  setOpen(true);
  trails.forEach(toggle);
  expect(useComparison.getState().trails.map(({ id }) => id)).toEqual(["b", "c", "d"]);
  trails.slice(1).forEach(toggle);
  expect(useComparison.getState()).toMatchObject({ trails: [], open: false });
});
