/** NOAA Space Weather Prediction Center: Kp index and the OVATION aurora forecast. */

import { z } from "zod";

import type { KpReading, Ovation } from "@/core/aurora";
import { SourceError, getJson } from "./http";

const BASE = "https://services.swpc.noaa.gov";
const SOURCE = "NOAA space weather";

const kpSchema = z.array(
  z.object({ time_tag: z.string(), kp: z.coerce.number(), observed: z.string() }),
);
const ovationSchema = z.object({
  "Observation Time": z.string(),
  "Forecast Time": z.string(),
  coordinates: z.array(z.tuple([z.number(), z.number(), z.number()])),
});

/** Timestamps are UTC, with or without a zone suffix. */
const utc = (text: string) => Date.parse(/Z|[+-]\d\d:\d\d$/.test(text) ? text : `${text}Z`);

export async function fetchKp(signal?: AbortSignal): Promise<KpReading[]> {
  const url = `${BASE}/products/noaa-planetary-k-index-forecast.json`;
  const rows = await getJson(url, kpSchema, { source: SOURCE, signal });
  return rows.map((row) => ({
    time: utc(row.time_tag),
    kp: row.kp,
    predicted: row.observed === "predicted",
  }));
}

export async function fetchOvation(signal?: AbortSignal): Promise<Ovation> {
  const url = `${BASE}/json/ovation_aurora_latest.json`;
  const payload = await getJson(url, ovationSchema, { source: SOURCE, signal });
  if (payload.coordinates.length !== 181 * 360) {
    throw new SourceError(SOURCE, "sent an incomplete aurora map.");
  }
  const values = Array.from({ length: 181 }, () => new Array<number>(360).fill(0));
  for (const [longitude, latitude, value] of payload.coordinates) {
    values[latitude + 90][longitude % 360] = value;
  }
  return {
    observedAt: utc(payload["Observation Time"]),
    validAt: utc(payload["Forecast Time"]),
    values,
  };
}
