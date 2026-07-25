/**
 * Weather warnings for Europe and fires seen from space. A job copies both every few hours (see
 * pipeline/trailsight_pipeline/hazards.py), because their services cannot be asked from a browser.
 */

import { z } from "zod";

import { distance, isInside, toPosition, type Coordinates, type Position } from "@/core/geo";
import { getJson } from "./http";
import { dataUrl, siteUrl } from "./site";

const position = z.tuple([z.number(), z.number()]);
const ring = z.array(position);
const warningsSchema = z.object({
  updated: z.number(),
  missing: z.array(z.string()),
  warnings: z.array(
    z.object({
      event: z.string(),
      level: z.number(),
      starts: z.number().nullable(),
      ends: z.number(),
      text: z.string(),
      sender: z.string(),
      codes: z.array(z.string()),
      rings: z.array(ring),
    }),
  ),
});
const regionsSchema = z.array(z.tuple([z.string(), z.array(ring)]));
const firesSchema = z.object({
  updated: z.number(),
  spots: z.array(z.tuple([z.number(), z.number(), z.number()])),
});

export type RegionalWarning = z.infer<typeof warningsSchema>["warnings"][number];
/** Longitude, latitude and the heat given off, in megawatts. */
export type FireSpot = z.infer<typeof firesSchema>["spots"][number];

const HALF_HOUR_MS = 30 * 60_000;
/** Older than this, the copy says nothing about today. */
const STALE_MS = 12 * 3_600_000;

const loadWarnings = () =>
  getJson(dataUrl("hazards/warnings.json"), warningsSchema, {
    source: "The European weather warnings", keepMs: HALF_HOUR_MS, retries: 0,
  }); // prettier-ignore

let regions: Promise<[string, Position[][]][]> | null = null;
const loadRegions = () =>
  (regions ??= getJson(siteUrl("data/warning-regions.json"), regionsSchema, {
    source: "The warning regions",
  }).catch((error: unknown) => {
    regions = null;
    throw error;
  }));

/** Countries that send outlines instead of region codes, as rough boxes: west, south, east, north. */
const OUTLINE_COUNTRIES: Record<string, [number, number, number, number]> = {
  NO: [4.5, 57.9, 31.2, 71.3],
  SE: [11, 55.3, 24.2, 69.1],
  GB: [-8.7, 49.8, 1.8, 60.9],
  CH: [5.95, 45.8, 10.5, 47.81],
  SI: [13.4, 45.4, 16.6, 46.9],
  EE: [21.7, 57.5, 28.2, 59.7],
  AD: [1.4, 42.4, 1.8, 42.7],
};

export interface EuropeanWarnings {
  updated: number;
  warnings: RegionalWarning[];
}

/** Null where no European service is in charge, or its country is missing from the copy. */
export async function fetchEuropeanWarnings(at: Coordinates): Promise<EuropeanWarnings | null> {
  const { latitude, longitude } = at;
  if (latitude < 34 || latitude > 72 || longitude < -25 || longitude > 41) return null;
  const region = (await loadRegions()).find(([, rings]) => rings.some((one) => isInside(at, one)));
  const country =
    region?.[0].slice(0, 2) ??
    Object.entries(OUTLINE_COUNTRIES).find(
      ([, [west, south, east, north]]) =>
        longitude > west && longitude < east && latitude > south && latitude < north,
    )?.[0];
  if (!country) return null;
  const { updated, missing, warnings } = await loadWarnings();
  if (missing.includes(country) || Date.now() - updated > STALE_MS) return null;
  return {
    updated,
    warnings: warnings
      .filter(({ ends }) => ends > Date.now())
      .filter(
        ({ codes, rings }) =>
          (region && codes.includes(region[0])) || rings.some((one) => isInside(at, one)),
      )
      .sort((a, b) => b.level - a.level),
  };
}

export const loadFires = () =>
  getJson(dataUrl("hazards/fires.json"), firesSchema, {
    source: "The satellite fire map", keepMs: HALF_HOUR_MS, retries: 0,
  }); // prettier-ignore

export interface HeatNearby {
  updated: number;
  count: number;
  nearest: number;
}

/** Heat that satellites saw around a place in the past day. */
export async function fetchHeat(at: Coordinates, reach: number): Promise<HeatNearby> {
  const { updated, spots } = await loadFires();
  if (Date.now() - updated > 2 * STALE_MS)
    throw new Error("The satellite fire map is out of date.");
  const here = toPosition(at);
  const gaps = spots
    .filter(([x, y]) => Math.abs(y - at.latitude) < 0.5 && Math.abs(x - at.longitude) < 1)
    .map(([x, y]) => distance([x, y], here))
    .filter((gap) => gap < reach);
  return { updated, count: gaps.length, nearest: Math.min(...gaps) };
}
