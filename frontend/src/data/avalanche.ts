/** Today's avalanche danger from the official warning services of North America and Europe. */

import { z } from "zod";

import { isInside, type Coordinates, type Position } from "@/core/geo";
import { getJson } from "./http";
import { inUnitedStates } from "./safety";
import { siteUrl } from "./site";

export interface Avalanche {
  center: string;
  /** 1 low to 5 extreme. */
  level: number;
  advice: string;
  link: string;
}

export const DANGER = ["", "Low", "Moderate", "Considerable", "High", "Extreme"];

type Region = [west: number, south: number, east: number, north: number];
const inBox = ({ latitude, longitude }: Coordinates, [west, south, east, north]: Region) =>
  longitude > west && longitude < east && latitude > south && latitude < north;
const CANADA: Region = [-141, 48.2, -56, 70];
const EUROPE: Region = [-25, 35, 41, 72];

const KEEP_MS = 2 * 3_600_000;

/** Null where no service covers the place, or none has a rating today. */
export async function fetchAvalanche(
  at: Coordinates,
  signal?: AbortSignal,
): Promise<Avalanche | null> {
  if (inUnitedStates(at)) {
    const found = await inAmerica(at, signal);
    if (found) return found;
  }
  if (inBox(at, CANADA)) return inCanada(at, signal);
  if (inBox(at, EUROPE)) return inEurope(at, signal);
  return null;
}

const ring = z.array(z.array(z.number()));
const americanSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.discriminatedUnion("type", [
        z.object({ type: z.literal("Polygon"), coordinates: z.array(ring) }),
        z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ring)) }),
      ]),
      properties: z.object({
        center: z.string(),
        danger_level: z.number(),
        travel_advice: z.string().nullish(),
        link: z.string(),
      }),
    }),
  ),
});

async function inAmerica(at: Coordinates, signal?: AbortSignal): Promise<Avalanche | null> {
  const url = "https://api.avalanche.org/v2/public/products/map-layer";
  const { features } = await getJson(url, americanSchema, {
    source: "Avalanche.org", signal, keepMs: KEEP_MS,
  }); // prettier-ignore
  const zone = features.find(({ geometry }) => {
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    return polygons.some(([outer]) => isInside(at, outer));
  });
  // Level -1 means the center has no rating today, which is common outside the season.
  if (!zone || zone.properties.danger_level < 1) return null;
  const { center, danger_level: level, travel_advice: advice, link } = zone.properties;
  return { center, level, advice: advice ?? "", link };
}

const LEVELS: Record<string, number> = { low: 1, moderate: 2, considerable: 3, high: 4, extreme: 5 }; // prettier-ignore
const rating = z.object({ rating: z.object({ value: z.string() }) });
const canadianSchema = z.object({
  url: z.string().startsWith("https://"),
  report: z.object({
    title: z.string(),
    forecaster: z.string(),
    validUntil: z.string(),
    dangerRatings: z.array(z.object({ ratings: z.object({ alp: rating, tln: rating, btl: rating }) })), // prettier-ignore
  }),
});

async function inCanada(at: Coordinates, signal?: AbortSignal): Promise<Avalanche | null> {
  const point = `lat=${at.latitude.toFixed(3)}&long=${at.longitude.toFixed(3)}`;
  const url = `https://api.avalanche.ca/forecasts/en/products/point?${point}`;
  // Places outside of all forecast regions answer with an error.
  const found = await getJson(url, canadianSchema, {
    source: "Avalanche Canada", signal, keepMs: KEEP_MS, retries: 0,
  }).catch(() => null); // prettier-ignore
  const today = found?.report.dangerRatings[0]?.ratings;
  if (!found || !today || Date.parse(found.report.validUntil) < Date.now()) return null;
  const { title, forecaster } = found.report;
  const worst = Math.max(...Object.values(today).map((part) => LEVELS[part.rating.value] ?? 0));
  if (worst < 1) return null;
  return {
    center: `${forecaster}, region ${title}`,
    level: worst,
    advice: "The worst of alpine, treeline and below.",
    link: found.url,
  };
}

const position = z.tuple([z.number(), z.number()]);
const regionsSchema = z.array(z.tuple([z.string(), z.array(z.array(position))]));
const ratingsSchema = z.object({ maxDangerRatings: z.record(z.string(), z.number()) });

let regions: Promise<[string, Position[][]][]> | null = null;
const loadRegions = () =>
  (regions ??= getJson(siteUrl("data/avalanche-regions.json"), regionsSchema, {
    source: "The avalanche regions",
  }).catch((error: unknown) => {
    regions = null;
    throw error;
  }));

async function inEurope(at: Coordinates, signal?: AbortSignal): Promise<Avalanche | null> {
  const region = (await loadRegions()).find(([, rings]) => rings.some((one) => isInside(at, one)));
  if (!region) return null;
  const today = new Date().toISOString().slice(0, 10);
  const url = `https://static.avalanche.report/eaws_bulletins/${today}/${today}.ratings.json`;
  // Outside the season there is no file for the day.
  const ratings = await getJson(url, ratingsSchema, {
    source: "The European avalanche services", signal, keepMs: KEEP_MS, retries: 0,
  }).catch(() => null); // prettier-ignore
  const level = ratings?.maxDangerRatings[region[0]] ?? 0;
  if (level < 1) return null;
  return {
    center: `European Avalanche Warning Services, region ${region[0]}`,
    level,
    advice: "",
    link: "https://www.avalanches.org",
  };
}
