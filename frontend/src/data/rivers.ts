/** Stream gauges of the U.S. Geological Survey: how much water a nearby river carries right now. */

import { z } from "zod";

import { boundsAround, distance, toPosition, type Coordinates } from "@/core/geo";
import { compareFlow, type Flow } from "@/core/flow";
import { getJson } from "./http";
import { inUnitedStates } from "./safety";

const BASE = "https://api.waterdata.usgs.gov";
const SOURCE = "The U.S. Geological Survey";
/** Farther away a gauge says little about the streams on a trail. */
const REACH_M = 16_000;
const DISCHARGE = "00060";
const DAY_MS = 86_400_000;

const latestSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
      properties: z.object({
        monitoring_location_id: z.string(),
        time: z.string(),
        value: z.coerce.number(),
      }),
    }),
  ),
});
const normalsSchema = z.object({
  features: z.array(
    z.object({
      properties: z.object({
        monitoring_location_name: z.string(),
        data: z.array(
          z.object({
            values: z.array(
              z.object({
                computation: z.string(),
                sample_count: z.number(),
                values: z.array(z.coerce.number()).optional(),
                percentiles: z.array(z.coerce.number()).optional(),
              }),
            ),
          }),
        ),
      }),
    }),
  ),
});

export interface River extends Flow {
  name: string;
  /** Cubic metres per second. */
  discharge: number;
  distance: number;
  time: number;
  page: string;
}

const CUBIC_FOOT_M3 = 0.0283168;

/** The closest gauge that reported in the last day, or null when there is none nearby. */
export async function fetchRiver(at: Coordinates, signal?: AbortSignal): Promise<River | null> {
  if (!inUnitedStates(at)) return null;
  const { west, south, east, north } = boundsAround(at, REACH_M);
  const query = new URLSearchParams({
    f: "json",
    bbox: [west, south, east, north].map((value) => value.toFixed(2)).join(),
    parameter_code: DISCHARGE,
    time: "P1D",
    properties: "monitoring_location_id,time,value",
  });
  const { features } = await getJson(
    `${BASE}/ogcapi/v0/collections/latest-continuous/items?${query}`,
    latestSchema,
    { source: SOURCE, signal, keepMs: 30 * 60_000 },
  );
  const [nearest] = features
    .map(({ geometry, properties }) => ({
      ...properties,
      gap: distance(geometry.coordinates, toPosition(at)),
    }))
    .filter(({ gap, value }) => gap < REACH_M && value >= 0)
    .sort((a, b) => a.gap - b.gap);
  if (!nearest) return null;

  const id = nearest.monitoring_location_id;
  const date = nearest.time.slice(5, 10);
  const usual = new URLSearchParams({
    monitoring_location_id: id,
    parameter_code: DISCHARGE,
    start_date: date,
    end_date: date,
  });
  const normals = await getJson(
    `${BASE}/statistics/v0/observationNormals?${usual}`,
    normalsSchema,
    { source: SOURCE, signal, keepMs: 30 * DAY_MS },
  );
  const [station] = normals.features;
  if (!station) return null;
  const record = station.properties.data
    .flatMap(({ values }) => values)
    .find(({ computation }) => computation === "percentile");
  return {
    ...compareFlow(nearest.value, record?.percentiles ?? [], record?.values ?? []),
    years: record?.sample_count ?? null,
    name: titleCase(station.properties.monitoring_location_name),
    discharge: nearest.value * CUBIC_FOOT_M3,
    distance: nearest.gap,
    time: Date.parse(nearest.time),
    page: `https://waterdata.usgs.gov/monitoring-location/${id}/`,
  };
}

/** Station names are written in capitals: "NORTH FORK VIRGIN RIVER NEAR SPRINGDALE, UT". */
const titleCase = (name: string) =>
  name
    .toLowerCase()
    .replace(/(^|[\s(-])\p{L}/gu, (start) => start.toUpperCase())
    .replace(/\b(Near|At|Above|Below|Of|The|Nr|Bl|Ab)\b/g, (word) => word.toLowerCase())
    .replace(/, (\w\w)$/, (state) => state.toUpperCase());
