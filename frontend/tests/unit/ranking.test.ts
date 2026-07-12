import { readFileSync } from "node:fs";

import { beforeAll, expect, it } from "vitest";

import { SearchIndex, nearness, type Searchable } from "@/core/search";
import { distance } from "@/core/geo";

interface Entry extends Searchable {
  kind: string;
  latitude: number;
  longitude: number;
}

type Row = [string, string, number, string, number, number, number];

/** Checked against the published index, because ranking depends on its fame values. */
let index: SearchIndex<Entry>;
beforeAll(async () => {
  const { regions, places } = JSON.parse(readFileSync("public/data/places.json", "utf8")) as {
    regions: string[];
    places: Row[];
  };
  index = await SearchIndex.build(
    places.map(([name, aliases, region, kind, latitude, longitude, fame]) => ({
      name, aliases, region: regions[region], kind, latitude, longitude, fame,
    })), // prettier-ignore
  );
});

it.each([
  ["yosemite", "Yosemite National Park"],
  ["zion", "Zion National Park"],
  ["half dome", "Half Dome"],
  ["halfdome", "Half Dome"],
  ["eiger", "Eiger"],
  ["angels landing", "Angels Landing"],
  ["angles landing", "Angels Landing"],
  ["mist trail", "Mist Trail"],
  ["bridal veil falls yosemite", "Bridalveil Fall"],
  ["mt rainier", "Mount Rainier"],
  ["matterhorn", "Matterhorn"],
  ["delicate arch", "Delicate Arch"],
  ["lake louise", "Lake Louise"],
  ["niagara falls", "Niagara Falls"],
  ["everest", "Mount Everest"],
  ["yellowstone", "Yellowstone National Park"],
  ["torres del paine", "Torres del Paine National Park"],
  ["the wave", "The Wave"],
  ["the narrows", "The Narrows"],
  ["tour du mont blanc", "Tour du Mont Blanc"],
  ["dragons back", "Dragon's Back"],
])("puts the famous place first for “%s”", (query, expected) => {
  const names = index.search(query, 3).map(({ item }) => item.name);
  expect(names[0]).toBe(expected);
});

it("prefers the namesake close to what the map shows", () => {
  const rainier: [number, number] = [-121.75, 46.8];
  const weigh = ({ longitude, latitude }: Entry) =>
    nearness(distance(rainier, [longitude, latitude]) / 1000);
  const [{ item }] = index.search("skyline trail", 1, weigh);
  expect(distance(rainier, [item.longitude, item.latitude])).toBeLessThan(40_000);
});
