/**
 * Official information from the National Park Service. A job publishes it as files with the site
 * (see pipeline/trailsight_pipeline/parks.py), so no key is needed or present here.
 */

import { z } from "zod";

import { toPosition, type Coordinates } from "@/core/geo";
import { parkAt, type Park, type ParkPlaces } from "@/core/parks";
import { getJson } from "./http";
import { dataUrl } from "./site";

const HOUR_MS = 3_600_000;
const position = z.tuple([z.number(), z.number()]);
const link = z.string().startsWith("https://").nullable();
const cost = z.object({ cost: z.string(), title: z.string(), note: z.string() });
const week = z.record(z.string(), z.string());
const hours = z.object({
  name: z.string(),
  note: z.string(),
  week,
  seasons: z.array(z.object({ name: z.string(), from: z.string(), to: z.string(), week })),
});

const indexSchema: z.ZodType<ParkPlaces[]> = z.array(
  z.object({ code: z.string().regex(/^[a-z]{4}$/), name: z.string(), places: z.array(position) }),
);

const parkSchema: z.ZodType<Park> = z.object({
  code: z.string(), name: z.string(), position: position.nullable(), url: link, about: z.string(),
  weather: z.string(), directions: z.string(), phone: z.string(), fees: z.array(cost),
  passes: z.array(cost), hours: z.array(hours), updated: z.string(),
  alerts: z.array(z.object({
    title: z.string(), text: z.string(), category: z.string(), url: link, updated: z.string(),
  })),
  hikes: z.array(z.object({
    name: z.string(), position: position.nullable(), url: link, about: z.string(),
    duration: z.string(), season: z.array(z.string()), pets: z.enum(["yes", "no", "leashed"]),
    petsNote: z.string(), reservation: z.boolean(), reservationNote: z.string(),
    access: z.string(), start: z.string(), tips: z.string(),
  })),
  campgrounds: z.array(z.object({
    name: z.string(), position: position.nullable(), url: link, reserve: link, about: z.string(),
    sites: z.number(), reservable: z.number(), firstCome: z.number(), fees: z.array(cost),
    water: z.string(), toilets: z.string(), phone: z.string(), phoneNote: z.string(),
  })),
  centers: z.array(z.object({
    name: z.string(), position: position.nullable(), url: link, hours: z.array(hours),
  })),
  lots: z.array(z.object({
    name: z.string(), position, about: z.string(), spaces: z.number(), accessible: z.number(),
    fees: z.array(cost),
  })),
  rules: z.object({
    timedEntryTitle: z.string(), timedEntry: z.string(), parkingFee: z.string(),
    takesNationalPass: z.boolean(),
  }).nullable(),
}); // prettier-ignore

const OPTIONS = { source: "The National Park Service data", retries: 0 };

let index: Promise<ParkPlaces[]> | null = null;
/** Empty when the site was published without park data. */
const loadIndex = (): Promise<ParkPlaces[]> =>
  (index ??= getJson(dataUrl("parks/index.json"), indexSchema, OPTIONS).catch(() => []));

/** The park around a place, or null outside of all parks. */
export async function fetchPark(at: Coordinates, signal?: AbortSignal): Promise<Park | null> {
  const found = parkAt(await loadIndex(), toPosition(at));
  if (!found) return null;
  return getJson(dataUrl(`parks/${found.code}.json`), parkSchema, { ...OPTIONS, signal });
}

/** Alerts change by the hour, so old ones are marked as such. */
export const isOld = ({ updated }: Park, now: number) => now - Date.parse(updated) > 48 * HOUR_MS;
