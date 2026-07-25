import { describe, expect, it } from "vitest";

import { PACES, toProfile, walkingHours } from "@/core/hike";
import { byUrgency, hoursOn, officialHike, parkAt, type OfficialHike } from "@/core/parks";

const hike = (name: string, position: [number, number] | null): OfficialHike => ({
  name, position, url: null, about: "", duration: "", season: [], pets: "no", petsNote: "",
  reservation: false, reservationNote: "", access: "", start: "", tips: "",
}); // prettier-ignore

describe("national parks", () => {
  const index = [
    { code: "zion", name: "Zion", places: [[-112.95, 37.25]] as [number, number][] },
    { code: "brca", name: "Bryce", places: [[-112.18, 37.6]] as [number, number][] },
  ];

  it("belong to a place only when something of theirs is close", () => {
    expect(parkAt(index, [-112.948, 37.269])?.code).toBe("zion");
    expect(parkAt(index, [-111, 40])).toBeNull();
  });

  it("match a trail by its whole name and its place", () => {
    const lines: [number, number][][] = [[[-112.95, 37.265], [-112.948, 37.27]]]; // prettier-ignore
    const hikes = [hike("Angels Landing", [-112.951, 37.259]), hike("Watchman Trail", null)];
    expect(officialHike(hikes, { name: "Angels Landing Trail", lines })?.name).toBe(
      "Angels Landing",
    );
    expect(officialHike(hikes, { name: "West Rim Trail", lines })).toBeNull();
    const elsewhere = [hike("Angels Landing", [-110, 40])];
    expect(officialHike(elsewhere, { name: "Angels Landing Trail", lines })).toBeNull();
  });

  it("put closures before notices", () => {
    const alert = (category: string) => ({ title: category, text: "", category, url: null, updated: "2026-12-01" }); // prettier-ignore
    const sorted = byUrgency(["Information", "Park Closure", "Caution", "Danger"].map(alert));
    expect(sorted.map(({ category }) => category)).toEqual([
      "Danger",
      "Park Closure",
      "Caution",
      "Information",
    ]);
  });

  it("know the hours of the season", () => {
    const week = { tuesday: "8:00AM - 7:00PM" };
    const winter = { name: "Winter", from: "2026-11-01", to: "2027-03-01", week: { tuesday: "9:00AM - 4:00PM" } }; // prettier-ignore
    const hours = { name: "", note: "", week, seasons: [winter] };
    expect(hoursOn(hours, "2026-12-29")).toBe("9:00AM - 4:00PM");
    expect(hoursOn(hours, "2026-06-30")).toBe("8:00AM - 7:00PM");
    expect(hoursOn(hours, "2026-12-30")).toBeNull();
  });
});

it("does not take the foot of a cliff for part of the trail", () => {
  const places = Array.from({ length: 20 }, (_, i) => ({
    along: i * 40,
    position: [0, i / 1000] as [number, number],
  }));
  const ridge = places.map((_, i) => 1500 + i * 6);
  const withCliffs = ridge.map((height, i) => (i === 7 || i === 12 ? height - 300 : height));
  const [clean, noisy] = [ridge, withCliffs].map((heights) => toProfile(places, heights));
  const hours = (profile: typeof clean) => walkingHours(profile, PACES.steady).at(-1)!;
  expect(hours(noisy)).toBeLessThan(hours(clean) * 1.15);
});
