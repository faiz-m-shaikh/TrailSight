import type { Coordinates } from "./geo.ts";

export const PLACE_KINDS = [
  "mountain", "range", "park", "lake", "canyon", "waterfall", "landmark", "trailhead", "trail",
  "town", "point",
] as const; // prettier-ignore
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** A spot on the map, which carries coordinates or a stand-in rather than the name of anything. */
export const isUnnamed = ({ name }: Pick<Place, "name">) =>
  /^\d+(\.\d+)?° [NS],|^(this spot|my location|shared trail)$/i.test(name);

export interface Place extends Coordinates {
  name: string;
  region: string;
  kind: PlaceKind;
}
