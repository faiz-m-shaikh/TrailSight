import { describe, expect, it } from "vitest";

import { PACES, paceName, walkingHours, type ProfilePoint } from "@/core/hike";
import type { OfficialHike, Park } from "@/core/parks";
import { entryOf, isRequired, permitsFor } from "@/core/permits";
import { waypointsAlong } from "@/core/waypoints";
import { toPlace } from "@/data/nearby";

const flat = (metres: number): ProfilePoint[] =>
  [0, 0.5, 1].map((share) => ({ along: share * metres, elevation: share === 0.5 ? 101 : 100, position: [0, share / 100] })); // prettier-ignore

describe("the pace", () => {
  it("follows speed, breaks and the time at the top", () => {
    const hours = (pace: { speed: number; rest: number; stop: number }) => walkingHours(flat(8000), pace).at(-1)!; // prettier-ignore
    expect(hours({ speed: 4, rest: 0, stop: 0 })).toBeCloseTo(2, 1);
    expect(hours({ speed: 4, rest: 15, stop: 0 })).toBeCloseTo(2.67, 1);
    expect(hours({ speed: 4, rest: 0, stop: 30 })).toBeCloseTo(2.5, 1);
    expect(paceName({ ...PACES.fast, stop: 20 })).toBe("fast");
    expect(paceName({ speed: 4.2, rest: 8, stop: 0 })).toBeNull();
  });
});

const HIKE: OfficialHike = {
  name: "Angels Landing", position: null, url: null, about: "", duration: "", season: [], pets: "no",
  petsNote: "", reservation: true, reservationNote: "Permits are required to hike Angels Landing.",
  access: "", start: "", tips: "",
}; // prettier-ignore
const PARK = {
  name: "Zion", phone: "435-772-3256", fees: [{ cost: "35.00", title: "Entrance - Private Vehicle", note: "" }],
  rules: { timedEntryTitle: "", timedEntry: "", parkingFee: "", takesNationalPass: true },
} as unknown as Park; // prettier-ignore

describe("permits", () => {
  it("come from the park in its own words", () => {
    const [permit] = permitsFor(PARK, HIKE, undefined);
    expect(permit.text).toBe(HIKE.reservationNote);
    expect(isRequired(permit)).toBe(true);
    expect(entryOf(PARK)).toEqual({ cost: 35, per: "car", takesNationalPass: true });
  });

  it("are not claimed for day hikes when only nights need one", () => {
    const reservationNote = "Backcountry permits are required for all overnight stays.";
    const [permit] = permitsFor(PARK, { ...HIKE, reservationNote }, undefined);
    expect(isRequired(permit)).toBe(false);
  });

  it("mention timed entry that is not certain yet without calling it needed", () => {
    const rules = { ...PARK.rules!, timedEntryTitle: "Timed entry reservations may be needed in 2026." }; // prettier-ignore
    const [permit] = permitsFor({ ...PARK, rules }, null, undefined);
    expect(isRequired(permit)).toBe(false);
  });

  it("stay silent where nothing is asked", () => {
    expect(
      permitsFor(PARK, { ...HIKE, reservation: false, reservationNote: "" }, undefined),
    ).toEqual([]);
  });
});

it("names the notable places of a route in walking order", () => {
  const route: [number, number][] = [[0, 0], [0, 0.01], [0, 0.02]]; // prettier-ignore
  const profile = route.map((position, i) => ({
    along: i * 1113,
    elevation: 100 + i * 50,
    position,
  }));
  const points = waypointsAlong({
    route,
    profile,
    shape: "return",
    names: { water: "Drinking water", viewpoint: "Viewpoint" },
    landmarks: [
      { kind: "water", name: null, position: [0.0002, 0.012] },
      { kind: "viewpoint", name: null, position: [0, 0.015] },
      { kind: "waterfall", name: "Vernal Fall", position: [0, 0.005] },
      { kind: "peak", name: "Far Peak", position: [0.05, 0.01] },
    ],
    own: [{ name: "Lunch spot", position: [0, 0.008] }],
  });
  expect(points.map(({ name }) => name)).toEqual([
    "Start",
    "Vernal Fall",
    "Lunch spot",
    "Drinking water",
    "Highest point",
  ]);
});

it("reads hotels and car parks from the map data", () => {
  const element = (tags: Record<string, string>) => ({ type: "node" as const, id: 1, lat: 37.19, lon: -112.99, tags }); // prettier-ignore
  const hotel = toPlace(element({ tourism: "hotel", name: "Desert Pearl Inn", stars: "3" }), [-112.99, 37.2]); // prettier-ignore
  expect(hotel).toMatchObject({ group: "stay", kind: "Hotel", facts: ["3 stars"] });
  expect(hotel!.away).toBeCloseTo(1113, -2);
  const parking = toPlace(element({ amenity: "parking", capacity: "40", fee: "yes" }), [0, 0]);
  expect(parking).toMatchObject({ name: "Parking", facts: ["40 spaces", "paid"] });
  expect(toPlace(element({ amenity: "bench" }), [0, 0])).toBeNull();
});
