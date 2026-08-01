/** Laser-scanned bare ground of the United States, from the USGS 3D Elevation Program. */

import { mercatorY, type Bounds, type Coordinates, type Position } from "@/core/geo";
import { inUnitedStates } from "./safety";

const SERVICE =
  "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
const EARTH_RADIUS = 6_378_137;
const WORLD_M = 2 * Math.PI * EARTH_RADIUS;
const PIXELS = 900;
/** Metres on the ground from the centre to each edge. About 2 m a pixel. */
const REACH_M = 900;
const TIMEOUT_MS = 30_000;
/** The service is often busy for a moment. */
const ATTEMPTS = 2;
const RETRY_AFTER_MS = 4000;
/** Near its edge the scan blends into the coarser ground around it. */
const BLEND_SHARE = 0.08;

export interface GroundScan {
  /** Height at a place on the web map, where the world spans 0 to 1. NaN outside the scan. */
  heightAt: (x: number, y: number) => number;
  /** How much to trust the scan there, falling to 0 at its edge. */
  weightAt: (x: number, y: number) => number;
}

const toMercator = ([longitude, latitude]: Position): [x: number, y: number] => [
  ((longitude * Math.PI) / 180) * EARTH_RADIUS,
  mercatorY(latitude) * EARTH_RADIUS,
];

/** Null outside the United States, or when the service does not answer in time. */
export async function fetchGroundScan(
  at: Coordinates,
  signal: AbortSignal,
): Promise<GroundScan | null> {
  if (!inUnitedStates(at)) return null;
  const [x, y] = toMercator([at.longitude, at.latitude]);
  const reach = REACH_M / Math.cos((at.latitude * Math.PI) / 180);
  const box: Bounds = { west: x - reach, south: y - reach, east: x + reach, north: y + reach };
  const query = new URLSearchParams({
    bbox: [box.west, box.south, box.east, box.north].map((value) => value.toFixed(1)).join(),
    bboxSR: "3857",
    imageSR: "3857",
    size: `${PIXELS},${PIXELS}`,
    format: "tiff",
    pixelType: "F32",
    interpolation: "RSP_BilinearInterpolation",
    f: "image",
  });
  for (let attempt = 0; attempt < ATTEMPTS && !signal.aborted; attempt++) {
    try {
      const response = await fetch(`${SERVICE}?${query}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      if (response.ok) return toScan(readFloatTiff(await response.arrayBuffer()), box);
    } catch {
      // The coarser terrain is already on screen, so nothing is lost.
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  }
  return null;
}

interface Raster {
  width: number;
  height: number;
  values: Float32Array;
}

function toScan({ width, height, values }: Raster, box: Bounds): GroundScan {
  const isGround = (value: number) => value > -430 && value < 6300;
  const across = (x: number) => ((x - 0.5) * WORLD_M - box.west) / (box.east - box.west);
  const down = (y: number) => (box.north - (0.5 - y) * WORLD_M) / (box.north - box.south);
  return {
    heightAt: (x, y) => {
      const [column, row] = [across(x) * width - 0.5, down(y) * height - 0.5];
      if (!(column >= 0 && row >= 0 && column < width - 1 && row < height - 1)) return NaN;
      const [c, r] = [Math.floor(column), Math.floor(row)];
      const i = r * width + c;
      const [a, b, d, e] = [values[i], values[i + 1], values[i + width], values[i + width + 1]];
      if (!isGround(a) || !isGround(b) || !isGround(d) || !isGround(e)) return NaN;
      const [s, t] = [column - c, row - r];
      return (a + (b - a) * s) * (1 - t) + (d + (e - d) * s) * t;
    },
    weightAt: (x, y) => {
      const [u, v] = [across(x), down(y)];
      return Math.min(Math.max(Math.min(u, v, 1 - u, 1 - v) / BLEND_SHARE, 0), 1);
    },
  };
}

const TAG = { width: 256, height: 257, compression: 259, tileWidth: 322, tileHeight: 323, offsets: 324 }; // prettier-ignore
const TYPE_SIZE: Record<number, 2 | 4> = { 3: 2, 4: 4 };

/** Reads the one kind of TIFF this service sends: uncompressed 32-bit floats in square tiles. */
export function readFloatTiff(buffer: ArrayBuffer): Raster {
  const view = new DataView(buffer);
  const little = view.getUint16(0) === 0x4949;
  if (view.getUint16(2, little) !== 42) throw new Error("Not a TIFF file.");
  const directory = view.getUint32(4, little);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < view.getUint16(directory, little); i++) {
    const entry = directory + 2 + i * 12;
    const [type, count] = [view.getUint16(entry + 2, little), view.getUint32(entry + 4, little)];
    const size = TYPE_SIZE[type];
    if (!size) continue;
    const start = size * count > 4 ? view.getUint32(entry + 8, little) : entry + 8;
    tags.set(
      view.getUint16(entry, little),
      Array.from({ length: count }, (_, n) =>
        size === 2 ? view.getUint16(start + n * 2, little) : view.getUint32(start + n * 4, little),
      ),
    );
  }
  const one = (tag: number) => tags.get(tag)?.[0] ?? 0;
  const [width, height] = [one(TAG.width), one(TAG.height)];
  const [tileWidth, tileHeight] = [one(TAG.tileWidth), one(TAG.tileHeight)];
  if (one(TAG.compression) !== 1 || !tileWidth) throw new Error("Unexpected kind of TIFF.");
  const values = new Float32Array(width * height);
  tags.get(TAG.offsets)!.forEach((offset, index) => {
    const across = Math.ceil(width / tileWidth);
    const [left, top] = [(index % across) * tileWidth, Math.floor(index / across) * tileHeight];
    for (let row = 0; row < Math.min(tileHeight, height - top); row++) {
      for (let column = 0; column < Math.min(tileWidth, width - left); column++) {
        values[(top + row) * width + left + column] = view.getFloat32(
          offset + (row * tileWidth + column) * 4,
          little,
        );
      }
    }
  });
  return { width, height, values };
}
