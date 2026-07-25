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
});
