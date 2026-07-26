/**
 * Light pollution from the World Atlas of Artificial Night Sky Brightness, published with the site
 * as small pictures (see pipeline/trailsight_pipeline/darkness.py).
 */

import type { Coordinates } from "@/core/geo";
import { SourceError } from "./http";
import { siteUrl } from "./site";

/** Same layout as pipeline/trailsight_pipeline/darkness.py. */
const GRID = { north: 85, south: -60, wide: 45, high: 29, perDegree: 20 };
const [NATURAL_SKY, BRIGHTEST] = [22, 16.5];
const [COLUMNS, ROWS] = [360 * GRID.perDegree, (GRID.north - GRID.south) * GRID.perDegree];
const [WIDTH, HEIGHT] = [GRID.wide * GRID.perDegree, GRID.high * GRID.perDegree];

/** Brightness of the sky for each stored value, darkest first. */
const BRIGHTNESS = Float32Array.from(
  { length: 256 },
  (_, stored) => NATURAL_SKY - (stored / 255) ** 2 * (NATURAL_SKY - BRIGHTEST),
);

const parts = new Map<string, Promise<Uint8Array>>();

function loadPart(column: number, row: number): Promise<Uint8Array> {
  const name = `${column}-${row}`;
  const known = parts.get(name);
  if (known) return known;
  const loading = readPart(name).catch((error: unknown) => {
    parts.delete(name);
    throw error;
  });
  parts.set(name, loading);
  return loading;
}

async function readPart(name: string): Promise<Uint8Array> {
  const response = await fetch(siteUrl(`data/darkness/${name}.webp`)).catch(() => null);
  if (!response?.ok) throw new SourceError("The dark sky map", "could not load.");
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
  const context = new OffscreenCanvas(WIDTH, HEIGHT).getContext("2d", {
    willReadFrequently: true,
  })!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
  return Uint8Array.from({ length: WIDTH * HEIGHT }, (_, index) => data[index * 4]);
}

const PARTS_ACROSS = 360 / GRID.wide;
const wrap = (column: number) => ((column % COLUMNS) + COLUMNS) % COLUMNS;
const limit = (row: number) => Math.min(Math.max(row, 0), ROWS - 1);

/** The two neighbours of each place along one axis of the grid, and the share of the second. */
function neighbours(places: ArrayLike<number>, turn: (index: number) => number) {
  const [before, after] = [new Int32Array(places.length), new Int32Array(places.length)];
  const share = new Float32Array(places.length);
  for (let i = 0; i < places.length; i++) {
    const whole = Math.floor(places[i]);
    before[i] = turn(whole);
    after[i] = turn(whole + 1);
    share[i] = places[i] - whole;
  }
  return { before, after, share };
}

/**
 * Brightness of a moonless sky where each latitude meets each longitude, row by row, in magnitudes
 * per square arc second. Eased between the values of the grid, so that a map has no steps.
 */
export async function readSky(longitudes: ArrayLike<number>, latitudes: ArrayLike<number>) {
  const x = neighbours(
    Array.from(longitudes, (at) => (at + 180) * GRID.perDegree - 0.5),
    wrap,
  );
  const y = neighbours(Array.from(latitudes, (at) => (GRID.north - at) * GRID.perDegree - 0.5), limit); // prettier-ignore
  const partsOf = (axis: { before: Int32Array; after: Int32Array }, size: number) =>
    new Set([...axis.before, ...axis.after].map((index) => Math.floor(index / size)));
  const loaded: Uint8Array[] = [];
  await Promise.all(
    [...partsOf(y, HEIGHT)].flatMap((row) =>
      [...partsOf(x, WIDTH)].map(async (column) => {
        loaded[row * PARTS_ACROSS + column] = await loadPart(column, row);
      }),
    ),
  );
  const at = (column: number, row: number) => {
    const part = Math.floor(row / HEIGHT) * PARTS_ACROSS + Math.floor(column / WIDTH);
    return BRIGHTNESS[loaded[part][(row % HEIGHT) * WIDTH + (column % WIDTH)]];
  };
  const sky = new Float32Array(longitudes.length * latitudes.length);
  let index = 0;
  for (let row = 0; row < latitudes.length; row++) {
    const isCovered = latitudes[row] <= GRID.north && latitudes[row] >= GRID.south;
    const [top, bottom, t] = [y.before[row], y.after[row], y.share[row]];
    for (let column = 0; column < longitudes.length; column++) {
      const [left, right, s] = [x.before[column], x.after[column], x.share[column]];
      sky[index++] = !isCovered
        ? NATURAL_SKY
        : (at(left, top) * (1 - s) + at(right, top) * s) * (1 - t) +
          (at(left, bottom) * (1 - s) + at(right, bottom) * s) * t;
    }
  }
  return sky;
}

/** Brightness of a moonless sky at one place. */
export const fetchDarkness = async ({ latitude, longitude }: Coordinates): Promise<number> =>
  (await readSky([longitude], [latitude]))[0];
