/** Local metric coordinates around one place: x east, z south, y up, all in metres. */

import { mercatorY, type Coordinates, type Position } from "@/core/geo";

const METERS_PER_DEGREE = 111_320;

export interface Frame {
  toLocal: (position: Position) => { x: number; z: number };
  toPosition: (x: number, z: number) => Position;
}

/** Flat enough for the few tens of kilometres someone can see from a trail. */
export function createFrame({ latitude, longitude }: Coordinates): Frame {
  const perLongitude = METERS_PER_DEGREE * Math.cos((latitude * Math.PI) / 180);
  return {
    toLocal: ([lon, lat]) => ({
      x: (lon - longitude) * perLongitude,
      z: (latitude - lat) * METERS_PER_DEGREE,
    }),
    toPosition: (x, z) => [longitude + x / perLongitude, latitude - z / METERS_PER_DEGREE],
  };
}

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

/** Position of a point inside a tile, where u and v run from 0 at the north-west corner. */
export function positionInTile({ z, x, y }: TileId, u: number, v: number): Position {
  const scale = 2 ** z;
  const mercator = Math.PI * (1 - (2 * (y + v)) / scale);
  return [((x + u) / scale) * 360 - 180, (Math.atan(Math.sinh(mercator)) * 180) / Math.PI];
}

export const parentOf = ({ z, x, y }: TileId, zoom: number): TileId => ({
  z: zoom,
  x: x >> (z - zoom),
  y: y >> (z - zoom),
});

export const tileKey = ({ z, x, y }: TileId) => `${z}/${x}/${y}`;

/** Tiles within `radius` steps of a centre, nearest first. */
export function tilesAround(center: TileId, radius: number): TileId[] {
  const tiles: TileId[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      tiles.push({ z: center.z, x: center.x + dx, y: center.y + dy });
    }
  }
  const steps = (tile: TileId) => Math.hypot(tile.x - center.x, tile.y - center.y);
  return tiles.sort((a, b) => steps(a) - steps(b));
}
