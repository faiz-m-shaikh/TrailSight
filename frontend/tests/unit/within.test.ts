import { readFileSync } from "node:fs";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { searchLocal } from "@/data/search";

beforeAll(() => {
  // The site's own files, read from where they are published.
  vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(`public${url}`)));
});
afterAll(() => vi.unstubAllGlobals());

it.each([
  ["Watchman Trail Zion", "Watchman Trail", 37.2],
  ["yosemite mist trail", "Mist Trail", 37.7],
  ["mount rainier skyline trail", "Skyline Trail Loop", 46.8],
])("finds “%s” by the area it is in", async (query, name, latitude) => {
  const [first] = await searchLocal(query);
  expect(first.name).toBe(name);
  expect(first.latitude).toBeCloseTo(latitude, 0);
});

it.each([
  ["half dome", "h-half-dome"],
  ["angels landing", "h-angels-landing"],
  ["angles landing", "h-angels-landing"],
  ["mt whitney", "h-mount-whitney"],
  ["preikestolen", "h-preikestolen"],
  ["pulpit rock", "h-preikestolen"],
  ["old rag", "h-old-rag-circuit"],
])("opens the whole hike for “%s”", async (query, id) => {
  const [first] = await searchLocal(query);
  expect(first.trailId).toBe(id);
});

it.each([
  ["yosemite", "Yosemite National Park"],
  ["zion", "Zion National Park"],
  ["matterhorn", "Matterhorn"],
  ["everest", "Mount Everest"],
  ["banff", "Banff National Park"],
  ["glacier", "Glacier National Park"],
  ["smoky mountains", "Great Smoky Mountains National Park"],
  ["mount rainier", "Mount Rainier"],
  ["acadia", "Acadia National Park"],
])("puts the famous %s first", async (query, name) => {
  const [first] = await searchLocal(query);
  expect(first.name).toBe(name);
});

it.each(["skyline trail rainier", "mist trail", "bright angel trail"])(
  "opens the whole hike for “%s” too",
  async (query) => {
    const [first, ...others] = await searchLocal(query);
    expect(first.trailId).toBeDefined();
    expect(others.map(({ trailId }) => trailId)).not.toContain(first.trailId);
  },
);

it("offers the hike below the mountain it leads to", async () => {
  const found = await searchLocal("fitz roy");
  expect(found.slice(0, 4).map(({ trailId }) => trailId)).toContain("h-laguna-de-los-tres");
});
