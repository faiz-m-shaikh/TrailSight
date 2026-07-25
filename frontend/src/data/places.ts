/** Our own index of outdoor places, published with the site. See pipeline/trailsight_pipeline/places.py. */

import { z } from "zod";

import { distance, toPosition, type Coordinates } from "@/core/geo";
import { PLACE_KINDS, type Place } from "@/core/place";
import { words, type Searchable } from "@/core/search";
import type { Picture } from "@/core/trail";
import { getJson } from "./http";
import { siteUrl } from "./site";

export interface Match extends Place, Searchable {
  score: number;
  /** Shown with its credit. */
  picture: Picture | null;
  /** Picture of its article, by file name. */
  image: string | null;
  note: string;
  /** Present for well-known hikes, which open as a whole. */
  trailId?: string;
}

const rowSchema = z.tuple([
  z.string(), z.string(), z.number(), z.enum(PLACE_KINDS), z.number(), z.number(), z.number(),
]); // prettier-ignore

/** Regions repeat, so rows point into one list of them. */
const indexSchema = z.object({ regions: z.array(z.string()), places: z.array(rowSchema) });

let known: Promise<Match[]> | null = null;

/** Every place of our own index, loaded once when something first needs it. */
export function loadPlaces(): Promise<Match[]> {
  known ??= getJson(siteUrl("data/places.json"), indexSchema, { source: "Place search" })
    .then(
      ({ regions, places }) =>
      places.map(
        ([name, aliases, region, kind, latitude, longitude, fame]): Match => ({
          name, aliases, region: regions[region], kind, latitude, longitude, fame,
          score: 0, picture: null, image: null, note: "",
        }),
      ), // prettier-ignore
    )
    .catch((error: unknown) => {
      known = null;
      throw error;
    });
  return known;
}

const ELSEWHERE_M = 60_000;

/** Whether a name also belongs to a place far away, so that it alone does not say which is meant. */
export async function hasNamesake(name: string[], at: Coordinates): Promise<boolean> {
  const places = await loadPlaces();
  return places.some((place) => {
    const own = words(place.name);
    return (
      name.every((word) => own.includes(word)) &&
      distance(toPosition(place), toPosition(at)) > ELSEWHERE_M
    );
  });
}
