/**
 * Reservations and reserves that a route crosses, from the two agencies that keep the record: the
 * Bureau of Indian Affairs and Natural Resources Canada.
 */

import { z } from "zod";

import type { Coordinates, Line } from "@/core/geo";
import { queryLayer } from "./arcgis";
import { inUnitedStates } from "./safety";

export const TRIBAL_LAYER =
  "https://biamaps.geoplatform.gov/server/rest/services/DivLTR/BIA_AIAN_National_LAR/MapServer/0";
export const FIRST_NATIONS_LAYER =
  "https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/0";
const DAY_MS = 86_400_000;

/** Boxes around Canada and the United States. The services know the exact border. */
const isInCanada = ({ latitude, longitude }: Coordinates) =>
  latitude > 41.6 && longitude > -141.1 && longitude < -52.5;

const tribal = z.object({ LARNAME: z.string() });
const reserve = z.object({ adminAreaNameEng: z.string() });

/** Tribes and First Nations whose land it is. Null where neither country keeps a record. */
export async function fetchNations(
  at: Coordinates,
  route: Line,
  signal?: AbortSignal,
): Promise<string[] | null> {
  const options = { within: { route }, signal, keepMs: 7 * DAY_MS };
  const isCovered = { us: inUnitedStates(at), canada: isInCanada(at) };
  if (!isCovered.us && !isCovered.canada) return null;
  const [tribes, reserves] = await Promise.all([
    isCovered.us
      ? queryLayer(TRIBAL_LAYER, tribal, {
          ...options, source: "The Bureau of Indian Affairs map", fields: ["LARNAME"],
        })
      : [],
    isCovered.canada
      ? queryLayer(FIRST_NATIONS_LAYER, reserve, {
          ...options, source: "The Canada Lands map", fields: ["adminAreaNameEng"],
        })
      : [],
  ]); // prettier-ignore
  const names = [
    ...tribes.map(({ properties }) => properties.LARNAME),
    ...reserves.map(({ properties }) => properties.adminAreaNameEng),
  ];
  return [...new Set(names)];
}
