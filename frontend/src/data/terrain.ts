/** Ground elevation from AWS Terrain Tiles, the same data the 3D map is drawn from. */

import { MAX_MERCATOR_LATITUDE, mercatorY, type Position } from "@/core/geo";
import { SourceError } from "./http";

export const TERRAIN_URL =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

const SOURCE = "Terrain Tiles";
const TILE = 256;
/** About 13 m per pixel at 45 degrees, close to the detail of the underlying surveys. */
const ZOOM = 13;
const MAX_TILES = 60;

const tiles = new Map<string, Promise<Uint8ClampedArray>>();

/** Terrarium packs metres as (red * 256 + green + blue / 256) - 32768. */
export const decodeTerrarium = (red: number, green: number, blue: number) =>
  red * 256 + green + blue / 256 - 32768;

type ReadPixels = (url: string) => Promise<Uint8ClampedArray>;

export async function fetchElevations(
  positions: Position[],
  read: ReadPixels = readPixels,
): Promise<number[]> {
  return Promise.all(
    positions.map(async (position) => {
      const { tileX, tileY, x, y } = locate(position);
      const pixels = await loadTile(tileX, tileY, read);
      const at = (column: number, row: number) => {
        const offset = (row * TILE + column) * 4;
        return decodeTerrarium(pixels[offset], pixels[offset + 1], pixels[offset + 2]);
      };
      // Eased between pixels, because steps from one to the next would count as climbing.
      const [left, top] = [Math.max(x - 0.5, 0), Math.max(y - 0.5, 0)];
      const [c, r] = [Math.min(Math.floor(left), TILE - 2), Math.min(Math.floor(top), TILE - 2)];
      const [s, t] = [Math.min(left - c, 1), Math.min(top - r, 1)];
      return (
        (at(c, r) * (1 - s) + at(c + 1, r) * s) * (1 - t) +
        (at(c, r + 1) * (1 - s) + at(c + 1, r + 1) * s) * t
      );
    }),
  );
}

/** The tile a position is in, and the place inside it in pixels. */
export function locate([longitude, latitude]: Position) {
  const clamped = Math.min(Math.max(latitude, -MAX_MERCATOR_LATITUDE), MAX_MERCATOR_LATITUDE);
  const size = TILE * 2 ** ZOOM;
  const px = Math.min(((longitude + 180) / 360) * size, size - 1e-6);
  const py = (0.5 - mercatorY(clamped) / (2 * Math.PI)) * size;
  const pixelY = Math.min(Math.max(py, 0), size - 1e-6);
  return {
    tileX: Math.floor(px / TILE),
    tileY: Math.floor(pixelY / TILE),
    x: px % TILE,
    y: pixelY % TILE,
  };
}

function loadTile(x: number, y: number, read: ReadPixels): Promise<Uint8ClampedArray> {
  const key = `${x}/${y}`;
  const known = tiles.get(key);
  if (known) return known;
  const url = TERRAIN_URL.replace("{z}", String(ZOOM))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
  const loading = read(url).catch((error: unknown) => {
    tiles.delete(key);
    throw error;
  });
  tiles.set(key, loading);
  if (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value!);
  return loading;
}

/** Colours exactly as stored. Any colour management would change the encoded heights. */
export async function readPixels(url: string): Promise<Uint8ClampedArray> {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new SourceError(SOURCE, "cannot be reached.");
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}
