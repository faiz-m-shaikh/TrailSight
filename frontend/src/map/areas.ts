/** What official agencies draw on the map: tribal land and wildfires. */

import { z } from "zod";

import { padBounds, type Bounds, type Line, type Position } from "@/core/geo";
import { queryLayer } from "@/data/arcgis";
import { FIRST_NATIONS_LAYER, TRIBAL_LAYER } from "@/data/land";
import { FIRES_LAYER } from "@/data/safety";

export interface Area {
  name: string;
  /** What kind of area, for the colour and the second line of its label. */
  kind: string;
  outline: Position[][];
}

const HOUR_MS = 3_600_000;

const tribe = z.object({ LARNAME: z.string() });
const reserve = z.object({ adminAreaNameEng: z.string() });
const fire = z.object({
  poly_IncidentName: z.string().nullish(),
  attr_PercentContained: z.number().nullish(),
});

/** The areas in a view, drawn only as finely as the zoom can show. */
const viewOf = (bounds: Bounds, zoom: number, signal: AbortSignal) => ({
  within: { bounds },
  detail: 360 / 2 ** zoom / 400,
  signal,
  timeoutMs: 25_000,
});

const touches = (bounds: Bounds, west: number, south: number, east: number, north: number) =>
  bounds.west < east && bounds.east > west && bounds.south < north && bounds.north > south;
const inAmerica = (bounds: Bounds) => touches(bounds, -180, 17, -64, 72);
const inCanada = (bounds: Bounds) => touches(bounds, -141, 41.6, -52, 84);

/** Reservations of the United States and reserves of Canada. */
export async function fetchLandAreas(
  bounds: Bounds,
  zoom: number,
  signal: AbortSignal,
): Promise<Area[]> {
  const view = { ...viewOf(bounds, zoom, signal), keepMs: 24 * HOUR_MS };
  const found = await Promise.allSettled([
    inAmerica(bounds)
      ? queryLayer(TRIBAL_LAYER, tribe, { ...view, source: "The Bureau of Indian Affairs map", fields: ["LARNAME"] }).then((rows) => rows.map(({ properties, outline }): Area => ({ name: properties.LARNAME, kind: "Tribal land", outline })))
      : [],
    inCanada(bounds)
      ? queryLayer(FIRST_NATIONS_LAYER, reserve, { ...view, source: "The Canada Lands map", fields: ["adminAreaNameEng"] }).then((rows) => rows.map(({ properties, outline }): Area => ({ name: properties.adminAreaNameEng, kind: "Tribal land", outline })))
      : [],
  ]); // prettier-ignore
  // One missing country would look like land without nations, so it is asked for again later.
  const failed = found.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  return found.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
}

const WHOLE_COUNTRY: Bounds = { west: -170, south: 18, east: -65, north: 71 };

/** All fires that crews have mapped, few enough to load at once. United States only. */
export async function fetchFireAreas(signal: AbortSignal): Promise<Area[]> {
  const found = await queryLayer(FIRES_LAYER, fire, {
    ...viewOf(WHOLE_COUNTRY, 7, signal),
    source: "The wildfire map",
    fields: Object.keys(fire.shape),
    keepMs: HOUR_MS / 2,
  });
  // Fires that crews have fully contained stay on the list for months.
  const burning = found.filter(({ properties }) => (properties.attr_PercentContained ?? 0) < 100);
  return burning.map(({ properties, outline }) => ({
    name: `${properties.poly_IncidentName ?? "Unnamed"} fire`,
    kind: properties.attr_PercentContained == null ? "" : `${properties.attr_PercentContained}% contained`, // prettier-ignore
    outline,
  }));
}

export const toFeatures = (areas: Area[]): GeoJSON.Feature[] =>
  areas.map(({ name, kind, outline }) => ({
    type: "Feature",
    properties: { name, kind },
    geometry: { type: "MultiPolygon", coordinates: outline.map((ring: Line) => [ring]) },
  }));

const VIEW_MARGIN = 0.25;
/** A little more than the view, so that small moves need nothing new. */
export function widen(bounds: Bounds): Bounds {
  const metres = (bounds.north - bounds.south) * 111_320 * VIEW_MARGIN;
  return padBounds(bounds, metres);
}
export const contains = (outer: Bounds, inner: Bounds) =>
  outer.west <= inner.west && outer.east >= inner.east && outer.south <= inner.south && outer.north >= inner.north; // prettier-ignore
