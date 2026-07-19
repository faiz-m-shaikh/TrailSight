/** Reading map layers that public agencies publish with ArcGIS. */

import { z } from "zod";

import { simplify, type Bounds, type Line, type Position } from "@/core/geo";
import { getJson } from "./http";

const ring = z.array(z.tuple([z.number(), z.number()]).rest(z.number()));
const polygons = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("Polygon"), coordinates: z.array(ring) }),
    z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ring)) }),
  ])
  .nullable();

/** Only the outer edges, which is all that a map or a distance needs. */
export function outlines(geometry: z.infer<typeof polygons>): Line[] {
  if (!geometry) return [];
  const parts = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return parts.flatMap(([outer]) => (outer ? [outer.map(([x, y]): Position => [x, y])] : []));
}

interface LayerQuery {
  /** Shown to people when the request fails. */
  source: string;
  /** What to read, as the layer calls it. */
  fields: string[];
  where?: string;
  within: { bounds: Bounds } | { route: Line };
  /** Leave the outlines away when only the facts matter. */
  detail?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  keepMs?: number;
}

const ROUTE_DETAIL_M = 60;
const MOST_ROUTE_POINTS = 90;

/** A long route has to fit into an address, so it is drawn with fewer points. */
function shorten(route: Line): Line {
  let [line, detail] = [simplify(route, ROUTE_DETAIL_M), ROUTE_DETAIL_M];
  while (line.length > MOST_ROUTE_POINTS) line = simplify(route, (detail *= 2));
  return line;
}

/** Areas of a layer that touch a map view or a route. */
export async function queryLayer<T extends z.ZodRawShape>(
  url: string,
  properties: z.ZodObject<T>,
  query: LayerQuery,
): Promise<{ properties: z.infer<z.ZodObject<T>>; outline: Line[] }[]> {
  const { source, fields, within, detail, signal, timeoutMs, keepMs } = query;
  const parameters = new URLSearchParams({
    where: query.where ?? "1=1",
    inSR: "4326",
    outSR: "4326",
    outFields: fields.join(),
    f: "geojson",
    ...("bounds" in within
      ? {
          geometryType: "esriGeometryEnvelope",
          geometry: [within.bounds.west, within.bounds.south, within.bounds.east, within.bounds.north].map((value) => value.toFixed(3)).join(),
        }
      : {
          geometryType: "esriGeometryPolyline",
          geometry: JSON.stringify({
            paths: [shorten(within.route).map((at) => at.map((value) => Number(value.toFixed(4))))],
          }),
        }),
    ...(detail === undefined
      ? { returnGeometry: "false" }
      : { maxAllowableOffset: detail.toFixed(5), geometryPrecision: "4" }),
  }); // prettier-ignore
  const schema = z.object({
    features: z.array(z.object({ geometry: polygons.optional(), properties })),
  });
  const { features } = await getJson(`${url}/query?${parameters}`, schema, {
    source, signal, timeoutMs, keepMs,
  }); // prettier-ignore
  return features.map((feature) => ({
    properties: feature.properties as z.infer<z.ZodObject<T>>,
    outline: outlines(feature.geometry ?? null),
  }));
}
