/** The star map and the darkness estimate, both published with the site. */

import { z } from "zod";

import type { Coordinates, Position } from "@/core/geo";
import { getJson } from "./http";
import { siteUrl } from "./site";

const line = z.array(z.tuple([z.number(), z.number()]));
const schema = z.object({
  /** Right ascension, declination, magnitude and B-V colour. Brightest first. */
  stars: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])),
  names: z.array(z.tuple([z.number(), z.string()])),
  figures: z.array(z.object({ id: z.string(), lines: z.array(line) })),
  constellations: z.record(z.string(), z.tuple([z.string(), z.number(), z.number()])),
  /** Outlines from the faintest to the brightest part. */
  milkyWay: z.array(z.array(line)),
});
export type StarMap = z.infer<typeof schema>;
export type Star = StarMap["stars"][number];

let loading: Promise<StarMap> | null = null;
export function loadStars(): Promise<StarMap> {
  loading ??= getJson(siteUrl("data/sky.json"), schema, { source: "The star map" }).catch(
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Same layout as pipeline/trailsight_pipeline/darkness.py. */
const GRID = { north: 70, step: 0.1, darkest: 22.05, brightest: 16.95 };
/** Beyond the grid there are hardly any towns. */
const NATURAL_SKY = 21.95;

let grid: Promise<ImageData> | null = null;
async function loadGrid(): Promise<ImageData> {
  const response = await fetch(siteUrl("data/darkness.webp"));
  if (!response.ok) throw new Error("The darkness map could not load.");
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}

/** Estimated brightness of a moonless sky, in magnitudes per square arcsecond. */
export async function fetchDarkness({ latitude, longitude }: Coordinates): Promise<number> {
  grid ??= loadGrid().catch((error: unknown) => {
    grid = null;
    throw error;
  });
  const { data, width, height } = await grid;
  const row = Math.floor((GRID.north - latitude) / GRID.step);
  const column = Math.floor((longitude + 180) / GRID.step) % width;
  if (row < 0 || row >= height) return NATURAL_SKY;
  const stored = data[(row * width + column) * 4] / 255;
  return GRID.darkest - stored * (GRID.darkest - GRID.brightest);
}

/** Colour of a star from its B-V index, as red, green and blue from 0 to 1. */
export function starColor(index: number): [number, number, number] {
  const kelvin = 4600 * (1 / (0.92 * index + 1.7) + 1 / (0.92 * index + 0.62));
  // Eyes barely see colour in faint light, so the tints stay gentle.
  const warm = Math.min(Math.max((kelvin - 3500) / 6500, 0), 1);
  return [
    1 - 0.18 * Math.max(warm - 0.5, 0) * 2,
    0.86 + 0.12 * Math.min(warm * 2, 1),
    0.66 + 0.34 * warm,
  ];
}

export const asPosition = ([ascension, declination]: Star): Position => [ascension, declination];
