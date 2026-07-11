/** Squares of the web map, where the whole world spans 0 to 1. */

import { mercatorY, type Position } from "./geo.ts";

export interface TileId {
  z: number;
  x: number;
  y: number;
}

/** Place on the square web map, where the whole world spans 0 to 1. */
export const toWorld = ([longitude, latitude]: Position): [x: number, y: number] => [
  (longitude + 180) / 360,
  0.5 - mercatorY(latitude) / (2 * Math.PI),
];

export function tileAt(position: Position, z: number): TileId {
  const [x, y] = toWorld(position);
  return { z, x: Math.floor(x * 2 ** z), y: Math.floor(y * 2 ** z) };
}
