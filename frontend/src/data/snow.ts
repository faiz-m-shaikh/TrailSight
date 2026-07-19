/** Measured snow at SNOTEL stations of the U.S. Department of Agriculture. */

import { z } from "zod";

import { distance, toPosition, type Coordinates } from "@/core/geo";
import { getJson } from "./http";
import { siteUrl } from "./site";

const DATA_URL = "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data";
const SOURCE = "The snow stations of the USDA";
const REACH_M = 30_000;
/** A station this much higher or lower counts as one kilometre farther away. */
const HEIGHT_PER_KM = 25;
const MOST_HEIGHT_GAP_M = 450;
const INCH_CM = 2.54;
const DAY_MS = 86_400_000;
const LOOK_BACK_DAYS = 4;

const stationsSchema = z.array(
  z.tuple([z.string(), z.string(), z.number(), z.number(), z.number()]),
);
const dataSchema = z.array(
  z.object({
    data: z.array(
      z.object({ values: z.array(z.object({ date: z.string(), value: z.number().nullish() })) }),
    ),
  }),
);

export interface SnowStation {
  name: string;
  elevation: number;
  distance: number;
  /** Centimetres. */
  depth: number;
  date: string;
  page: string;
}

/** The reading of the station that is most like a place, by distance and height. */
export async function fetchSnowStation(
  at: Coordinates,
  elevation: number,
  now: number,
  signal?: AbortSignal,
): Promise<SnowStation | null> {
  const stations = await getJson(siteUrl("data/snow-stations.json"), stationsSchema, {
    source: SOURCE,
    signal,
  });
  const [nearest] = stations
    .map(([id, name, latitude, longitude, height]) => ({
      id, name, height,
      gap: distance(toPosition({ latitude, longitude }), toPosition(at)),
    }))
    .filter(({ gap, height }) => gap < REACH_M && Math.abs(height - elevation) < MOST_HEIGHT_GAP_M)
    .map((station) => ({
      ...station,
      unlike: station.gap / 1000 + Math.abs(station.height - elevation) / HEIGHT_PER_KM,
    }))
    .sort((a, b) => a.unlike - b.unlike); // prettier-ignore
  if (!nearest) return null;

  const day = (daysAgo: number) => new Date(now - daysAgo * DAY_MS).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    stationTriplets: nearest.id,
    elements: "SNWD",
    duration: "DAILY",
    beginDate: day(LOOK_BACK_DAYS),
    endDate: day(0),
  });
  const [answer] = await getJson(`${DATA_URL}?${query}`, dataSchema, {
    source: SOURCE, signal, keepMs: 3 * 3_600_000,
  }); // prettier-ignore
  const latest = answer?.data[0]?.values.findLast(({ value }) => typeof value === "number");
  if (!latest) return null;
  return {
    name: nearest.name,
    elevation: nearest.height,
    distance: nearest.gap,
    depth: Math.max(latest.value!, 0) * INCH_CM,
    date: latest.date,
    page: `https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=${nearest.id.split(":")[0]}`,
  };
}
