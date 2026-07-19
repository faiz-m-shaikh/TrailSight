/** Current air quality from AirNow, the public network of the U.S. Environmental Protection Agency. */

import { z } from "zod";

import type { Coordinates, Line } from "@/core/geo";
import { queryLayer } from "./arcgis";
import { inUnitedStates } from "./safety";

const LAYER =
  "https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/AirNowLatestContoursCombined/FeatureServer/0";
const schema = z.object({ gridcode: z.number(), Timestamp: z.number() });
const STALE_MS = 6 * 3_600_000;

/** The category from 1 good to 6 hazardous, or null where the network has no reading. */
export async function fetchAirNow(
  at: Coordinates,
  line: Line,
  now: number,
  signal?: AbortSignal,
): Promise<number | null> {
  if (!inUnitedStates(at)) return null;
  const found = await queryLayer(LAYER, schema, {
    source: "AirNow",
    fields: Object.keys(schema.shape),
    within: { route: line },
    signal,
    keepMs: 30 * 60_000,
  });
  const recent = found.filter(({ properties }) => now - properties.Timestamp < STALE_MS);
  const worst = Math.max(0, ...recent.map(({ properties }) => properties.gridcode));
  return worst >= 1 && worst <= 6 ? worst : null;
}
