import { expect, it } from "vitest";

import { parseArea, type Element } from "@/data/overpass";
import { joinCuts, readElements } from "@/data/tileElements";

const way = (id: number, name: string, points: [number, number][]): Element => ({
  type: "way",
  id,
  tags: { highway: "path", name },
  geometry: points.map(([lon, lat]) => ({ lon, lat })),
});

it("joins a trail that the border of a tile has cut", () => {
  const halves = [
    way(5, "Ridge Trail", [[-112.95, 37.2], [-112.94, 37.2]]),
    // About one metre from where the first half ends.
    way(9, "Ridge Trail", [[-112.94001, 37.2], [-112.93, 37.2]]),
  ]; // prettier-ignore
  expect(parseArea(halves).trails).toHaveLength(2);
  const { trails } = parseArea(joinCuts(halves));
  expect(trails.map(({ id, lines }) => [id, lines.length])).toEqual([["w5", 1]]);
});

it("keeps trails with different names apart", () => {
  const ways = [
    way(5, "Ridge Trail", [[-112.95, 37.2], [-112.94, 37.2]]),
    way(9, "Creek Trail", [[-112.94001, 37.2], [-112.93, 37.2]]),
  ]; // prettier-ignore
  expect(parseArea(joinCuts(ways)).trails).toHaveLength(2);
});

it("reads places with the tags they have in OpenStreetMap", () => {
  const layer = (features: { x: number; properties: Record<string, unknown> }[]) =>
    ({
      extent: 4096,
      length: features.length,
      feature: (index: number) => ({
        id: 731,
        type: 1,
        properties: features[index].properties,
        loadGeometry: () => [[{ x: features[index].x, y: 10 }]],
      }),
    }) as unknown as NonNullable<Parameters<typeof readElements>[0][string]>;
  const elements = readElements(
    {
      poi: layer([
        { x: 100, properties: { subclass: "hotel", name: "Lodge" } },
        { x: 100, properties: { subclass: "bus_stop", name: "Stop" } },
        // Belongs to the next tile.
        { x: 4100, properties: { subclass: "parking" } },
      ]),
      mountain_peak: layer([{ x: 5, properties: { class: "peak", name: "Top", ele: 1859 } }]),
    },
    (x, y) => [x, y],
    () => [],
  );
  expect(elements).toEqual([
    { type: "node", id: 73, lon: 100, lat: 10, tags: { tourism: "hotel", name: "Lodge" } },
    { type: "node", id: 73, lon: 5, lat: 10, tags: { natural: "peak", name: "Top", ele: "1859" } },
  ]);
  expect(parseArea(elements).facilities.map(({ kind, elevation }) => [kind, elevation])).toEqual([
    ["peak", 1859],
  ]);
});
