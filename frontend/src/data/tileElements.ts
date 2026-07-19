/**
 * Named trails and useful places read from the map tiles, in the form that Overpass gives them.
 * Both come from OpenStreetMap. The tiles know fewer details, but are always there.
 */

import type { VectorTile } from "@mapbox/vector-tile";

import { distance, type Line, type Position } from "@/core/geo";
import type { Element } from "./overpass";

type Layer = VectorTile["layers"][string] | undefined;
type Point = { x: number; y: number };

/** The tag that each kind of place carries in OpenStreetMap. The tiles only keep its value. */
const KEYS: Record<string, string> = {
  parking: "amenity", drinking_water: "amenity", toilets: "amenity", shelter: "amenity",
  fuel: "amenity", restaurant: "amenity", cafe: "amenity",
  hotel: "tourism", motel: "tourism", guest_house: "tourism", hostel: "tourism",
  chalet: "tourism", alpine_hut: "tourism", wilderness_hut: "tourism", camp_site: "tourism",
  caravan_site: "tourism", picnic_site: "tourism", viewpoint: "tourism",
  supermarket: "shop", convenience: "shop", outdoor: "shop",
  board: "information", map: "information",
}; // prettier-ignore
const FOOTPATHS = new Set(["path", "footway", "bridleway"]);
const PEAKS = new Set(["peak", "volcano"]);
/** Tiles round every point, so the two halves of a cut path can end this far apart. */
const CUT_GAP_M = 3;

/** The last digit of an id in the tiles stands for the type, and the rest is OpenStreetMap's. */
const idOf = (id: number | undefined) => Math.floor((id ?? 0) / 10);

export function readElements(
  layers: Record<string, Layer>,
  toPosition: (x: number, y: number) => Position,
  clip: (points: Point[], extent: number) => Line[],
): Element[] {
  const spots = (layer: Layer, tagsOf: (p: Record<string, unknown>) => Element["tags"] | null) => {
    const found: Element[] = [];
    for (let index = 0; index < (layer?.length ?? 0); index++) {
      const feature = layer!.feature(index);
      const tags = feature.type === 1 ? tagsOf(feature.properties) : null;
      const [{ x, y }] = feature.loadGeometry()[0];
      // Places just over the border are in the next tile as well.
      if (!tags || Math.min(x, y) < 0 || Math.max(x, y) >= layer!.extent) continue;
      const [lon, lat] = toPosition(x, y);
      found.push({ type: "node", id: idOf(feature.id), lat, lon, tags });
    }
    return found;
  };
  const named = (name: unknown): Element["tags"] => (name ? { name: String(name) } : {});
  return [
    ...readTrails(layers.transportation_name, toPosition, clip),
    ...spots(layers.poi, ({ subclass, name }) => {
      const key = KEYS[String(subclass)];
      return key ? { [key]: String(subclass), ...named(name) } : null;
    }),
    ...spots(layers.mountain_peak, ({ class: kind, name, ele }) =>
      PEAKS.has(String(kind)) ? { natural: String(kind), ...named(name), ...(ele ? { ele: String(ele) } : null) } : null,
    ), // prettier-ignore
  ];
}

function readTrails(
  layer: Layer,
  toPosition: (x: number, y: number) => Position,
  clip: (points: Point[], extent: number) => Line[],
): Element[] {
  const found: Element[] = [];
  for (let index = 0; index < (layer?.length ?? 0); index++) {
    const feature = layer!.feature(index);
    const { name, subclass } = feature.properties;
    if (!name || feature.type !== 2 || !FOOTPATHS.has(String(subclass))) continue;
    for (const part of feature.loadGeometry()) {
      for (const line of clip(part, layer!.extent)) {
        found.push({
          type: "way",
          id: idOf(feature.id),
          tags: { highway: String(subclass), name: String(name) },
          geometry: line.map(([x, y]) => {
            const [lon, lat] = toPosition(x, y);
            return { lat, lon };
          }),
        });
      }
    }
  }
  return found;
}

/** Makes the parts of a trail meet again where the border of a tile has cut it. */
export function joinCuts(elements: Element[]): Element[] {
  const ends = new Map<string, Position[]>();
  const meet = (name: string, { lat, lon }: { lat: number; lon: number }) => {
    const known = ends.get(name) ?? [];
    ends.set(name, known);
    let end = known.find((other) => distance(other, [lon, lat]) < CUT_GAP_M);
    if (!end) known.push((end = [lon, lat]));
    return { lon: end[0], lat: end[1] };
  };
  return elements.map((element) => {
    const { geometry, tags } = element;
    if (!geometry || geometry.length < 2) return element;
    const last = geometry.length - 1;
    return {
      ...element,
      geometry: geometry.map((point, index) =>
        point && (index === 0 || index === last) ? meet(tags.name, point) : point,
      ),
    };
  });
}
