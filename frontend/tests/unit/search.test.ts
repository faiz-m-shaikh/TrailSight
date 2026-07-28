import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import {
  SearchIndex,
  editDistance,
  prepare,
  queryWords,
  rank,
  relevance,
  words,
  type Searchable,
} from "@/core/search";
import { mergeMatches, type Match } from "@/data/search";

type Row = [string, string, number, string, number, number, number];

describe("the published index", () => {
  let index: SearchIndex<Searchable>;
  beforeAll(() => {
    const file = readFileSync("public/data/places.json", "utf8");
    const { regions, places } = JSON.parse(file) as { regions: string[]; places: Row[] };
    index = new SearchIndex(
      places.map(([name, aliases, region, , , , fame]) => ({
        name,
        aliases,
        region: regions[region],
        fame,
      })),
    );
  });

  it.each([
    ["yosemitee", "Yosemite National Park"],
    ["yelowstone", "Yellowstone National Park"],
    ["grnad canyon", "Grand Canyon"],
    ["mount ranier", "Mount Rainier"],
    ["mt rainier", "Mount Rainier"],
    ["angles landing", "Angels Landing"],
    ["mount everst", "Mount Everest"],
    ["arches np", "Arches National Park"],
    ["delicte arch utah", "Delicate Arch"],
    ["canyon grand", "Grand Canyon"],
    ["delicate arch ut", "Delicate Arch"],
  ])("finds %s", (typed, expected) => {
    expect(index.search(typed, 3)[0].item.name).toContain(expected);
  });

  it("does not list a whole state for its name alone", () => {
    const names = index
      .search("arizona", 5)
      .map(({ item }) => `${item.name} ${item.aliases}`.toLowerCase());
    expect(names.every((name) => name.includes("arizona"))).toBe(true);
  });
});

it("normalises accents, punctuation and abbreviations", () => {
  expect(words("Mt. Þingvellir's Café")).toEqual(["mount", "þingvellirs", "cafe"]);
  expect(editDistance("langing", "landing", 2)).toBe(1);
  expect(editDistance("adn", "and", 1)).toBe(1);
  expect(editDistance("abc", "xyz", 1)).toBeGreaterThan(1);
});

const match = (change: Partial<Match>): Match => ({
  name: "The Wave", aliases: "", region: "", kind: "landmark", latitude: 37, longitude: -112,
  fame: 1, score: 0, picture: null, image: null, note: "", ...change,
}); // prettier-ignore

it("puts the famous match first and merges records of one place", () => {
  const results = mergeMatches("the wave arizona", [
    match({ name: "Wave Motel", region: "Arizona", fame: 0 }),
    match({ region: "Arizona, United States" }),
    match({ region: "Rock formation in Arizona", fame: 50, image: "Wave.jpg", latitude: 37.001 }),
    match({ name: "Big Surf", region: "Water park in Tempe, Arizona", fame: 90 }),
  ]);
  expect(results.map(({ name }) => name)).toEqual(["The Wave", "Wave Motel"]);
  expect(results[0].image).toBe("Wave.jpg");
});

it("opens the trail rather than its mountain when someone types trail", () => {
  const [mountain, trail] = ["Eiger", "Eiger Trail"].map((name) =>
    prepare({ name, aliases: "", region: "", fame: 1 }),
  );
  const query = queryWords("Eiger Trail");
  expect(rank(relevance(query, trail), 150)).toBeGreaterThan(rank(relevance(query, mountain), 900));
});
