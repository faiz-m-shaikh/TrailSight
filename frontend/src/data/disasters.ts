/** Storms, floods, eruptions and quakes from GDACS, the alert system of the UN and the EU. */

import { z } from "zod";

import { distance, toPosition, type Coordinates } from "@/core/geo";
import { getJson } from "./http";

const URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP";
const schema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]).rest(z.number()) }),
      properties: z.object({
        eventtype: z.string(),
        eventid: z.number(),
        name: z.string(),
        alertlevel: z.string(),
        iscurrent: z.string(),
        url: z.object({ report: z.string().startsWith("https://") }),
      }),
    }),
  ),
});

/** How far each kind of event can matter to a hike, in kilometres. */
const REACH_KM: Record<string, number> = { TC: 400, FL: 120, VO: 80, EQ: 120, WF: 80 };

export interface Disaster {
  id: number;
  name: string;
  isRed: boolean;
  distance: number;
  link: string;
}

/** Only the serious ones, which GDACS marks orange or red. */
export async function fetchDisasters(at: Coordinates, signal?: AbortSignal): Promise<Disaster[]> {
  const { features } = await getJson(URL, schema, {
    source: "The disaster alert system", signal, keepMs: 30 * 60_000,
  }); // prettier-ignore
  return features
    .filter(
      ({ properties: p }) =>
        p.iscurrent === "true" && ["orange", "red"].includes(p.alertlevel.toLowerCase()),
    )
    .map(({ geometry, properties: p }) => ({
      id: p.eventid,
      name: p.name,
      isRed: p.alertlevel.toLowerCase() === "red",
      distance: distance([geometry.coordinates[0], geometry.coordinates[1]], toPosition(at)),
      link: p.url.report,
      reach: (REACH_KM[p.eventtype] ?? 0) * 1000,
    }))
    .filter((event) => event.distance < event.reach)
    .sort((a, b) => a.distance - b.distance);
}
