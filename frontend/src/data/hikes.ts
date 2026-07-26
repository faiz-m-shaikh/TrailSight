/** Well-known hikes, traced from the trailhead to the goal. Made by scripts/hikes/build.ts. */

import { z } from "zod";

import type { Match } from "./places";
import { distance, toPosition, type Coordinates, type Line } from "@/core/geo";
import { createTrail, type Trail } from "@/core/trail";
import { getJson } from "./http";
import { siteUrl } from "./site";

const schema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    area: z.string(),
    region: z.string(),
    shape: z.enum(["loop", "return", "oneway"]),
    also: z.array(z.string()).default([]),
    photo: z.string(),
    miles: z.number().optional(),
    source: z.string().startsWith("https://").optional(),
    /** Metres along and up, and hours at a steady pace, for the whole walk. */
    length: z.number(),
    gain: z.number(),
    hours: z.number(),
    picture: z
      .object({
        title: z.string().transform((title) => title.replace(/^File:|\.\w+$/g, "")),
        thumbnail: z.string().regex(/^https:\/\/\w+\.wikimedia\.org\//),
        page: z.string().startsWith("https://"),
        author: z.string(),
        licence: z.string(),
        licenceUrl: z.string().nullable(),
      })
      .optional(),
    permit: z.object({ title: z.string(), text: z.string(), from: z.string() }).optional(),
    gear: z.array(z.tuple([z.string(), z.string()])).optional(),
    line: z.array(z.tuple([z.number(), z.number()])).min(2),
  }),
);

type Facts = Omit<z.infer<typeof schema>[number], "id" | "name" | "line">;
export interface KnownHike extends Trail {
  known: Facts;
}

const PREFIX = "h-";
export const isKnownHike = (id: string) => id.startsWith(PREFIX);

let known: Promise<KnownHike[]> | null = null;

export function loadHikes(): Promise<KnownHike[]> {
  known ??= getJson(siteUrl("data/hikes.json"), schema, { source: "The list of well-known hikes" })
    .then((rows) =>
      rows.map(({ id, name, line, ...facts }) => ({
        ...createTrail(PREFIX + id, name, [line], []),
        known: facts,
      })),
    )
    .catch((error: unknown) => {
      known = null;
      throw error;
    });
  return known;
}

/** Hikes that pass within a distance of a place. */
export async function hikesNear(at: Coordinates, reach: number): Promise<KnownHike[]> {
  const position = toPosition(at);
  const passes = (line: Line) => line.some((point) => distance(point, position) < reach);
  return (await loadHikes()).filter(({ lines }) => passes(lines[0]));
}

/** About as many readers as the best-known mountains have. */
const FAME = 150;

/** One entry for each name a hike goes by. */
export async function hikesAsPlaces(): Promise<Match[]> {
  return (await loadHikes()).flatMap(({ id, name, known: { area, also, picture }, lines }) =>
    [name, ...also].map((called): Match => ({
      name: called, region: area, aliases: "", note: "", kind: "trail", fame: FAME, score: 0,
      picture: picture ?? null, image: null, trailId: id,
      longitude: lines[0][0][0], latitude: lines[0][0][1],
    })),
  ); // prettier-ignore
}
