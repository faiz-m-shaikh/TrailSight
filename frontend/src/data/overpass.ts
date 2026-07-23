/**
 * Trails and trail-side facilities from OpenStreetMap, through a public Overpass server. It is often
 * busy. Then the map tiles answer instead, with the same trails and places but fewer details.
 */

import { z } from "zod";

import {
  boundsAround,
  boundsOf,
  nearestOnLine,
  padBounds,
  type Bounds,
  type Coordinates,
  type Line,
  type Position,
} from "../core/geo.ts";
import {
  assembleTrails,
  createTrail,
  describeOwn,
  isWholeHike,
  type NamedWay,
  type Trail,
} from "../core/trail.ts";
import { SourceError, getJson } from "./http.ts";
import { fetchElements, tileReach, tilesFor } from "./paths";

/**
 * Open to any website, without registration. The main server, overpass-api.de, discourages websites
 * and requires an e-mail address on them.
 */
const SERVER = "https://overpass.private.coffee/api/interpreter";
const SOURCE = "OpenStreetMap";
const WEEK_MS = 7 * 24 * 3_600_000;
const QUERY_SECONDS = 25;
/** How long to wait for a busy server where the tiles can answer too, and where they cannot. */
const [SOON_MS, PATIENCE_MS] = [8000, 45_000];
const DETAILS_PATIENCE_MS = 15_000;
/** Tiles in each direction around a place. */
const TILE_MARGIN = 3;

export const TRAIL_RADIUS_M = 8000;
/** Ways of a long trail can lie far outside the area that was searched. */
const COMPLETION_REACH_M = 25_000;
const FACILITY_REACH_M = 400;
const PATH_REACH_M = 30;

const PATH_VALUES = /^(path|footway|bridleway|track|steps)$/;
const PATHS = `"highway"~"${PATH_VALUES.source}"`;

export type FacilityKind =
  | "trailhead" | "parking" | "water" | "spring" | "toilets" | "shelter" | "campsite"
  | "picnic" | "viewpoint" | "peak" | "waterfall" | "lake" | "information" | "bridge" | "ford"; // prettier-ignore

export interface Facility {
  id: string;
  kind: FacilityKind;
  name: string | null;
  position: Position;
  elevation: number | null;
  website: string | null;
  phone: string | null;
  /** For water: whether it is tagged safe to drink. Null when nobody has recorded it. */
  drinkable: boolean | null;
}

const FACILITY_TAGS: [key: string, value: string, kind: FacilityKind][] = [
  ["highway", "trailhead", "trailhead"],
  ["amenity", "parking", "parking"],
  ["amenity", "drinking_water", "water"],
  ["natural", "spring", "spring"],
  ["amenity", "toilets", "toilets"],
  ["amenity", "shelter", "shelter"],
  ["tourism", "alpine_hut", "shelter"],
  ["tourism", "wilderness_hut", "shelter"],
  ["tourism", "camp_site", "campsite"],
  ["tourism", "camp_pitch", "campsite"],
  ["tourism", "picnic_site", "picnic"],
  ["tourism", "viewpoint", "viewpoint"],
  ["natural", "peak", "peak"],
  ["natural", "volcano", "peak"],
  ["waterway", "waterfall", "waterfall"],
  ["natural", "water", "lake"],
  ["information", "board", "information"],
  ["information", "map", "information"],
  ["ford", "yes", "ford"],
];
/** Bridges are part of the path itself rather than a thing beside it. */
const isBridge = (tags: Record<string, string>) =>
  PATH_VALUES.test(tags.highway ?? "") && tags.bridge !== undefined && tags.bridge !== "no";
/** Unnamed ones of these are puddles, or labels without meaning. */
const NAME_REQUIRED = new Set<FacilityKind>([
  "peak", "lake",
]); // prettier-ignore

const pointSchema = z.object({ lat: z.number(), lon: z.number() });
const elementSchema = z.object({
  type: z.enum(["node", "way", "relation"]),
  id: z.number(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  center: pointSchema.optional(),
  tags: z.record(z.string(), z.string()).default({}),
  geometry: z.array(pointSchema.nullable()).optional(),
  members: z
    .array(
      z.object({
        type: z.string(),
        ref: z.number(),
        geometry: z.array(pointSchema.nullable()).optional(),
      }),
    )
    .optional(),
});
export type Element = z.infer<typeof elementSchema>;
const responseSchema = z.object({
  remark: z.string().optional(),
  elements: z.array(elementSchema),
});

export interface TrailArea {
  trails: Trail[];
  facilities: Facility[];
}

const box = ({ south, west, north, east }: Bounds) =>
  [south, west, north, east].map((value) => value.toFixed(3)).join();

/** Named trails around a place, with the landmarks near them. */
export async function fetchTrailArea(at: Coordinates, signal?: AbortSignal): Promise<TrailArea> {
  const bounds = boundsAround(at, TRAIL_RADIUS_M);
  const elements = await query(
    `[bbox:${box(bounds)}];
    (
      way["highway"~"^(path|footway|bridleway)$"]["name"];
      way["highway"="track"]["name"]["sac_scale"];
      relation["route"="hiking"]["name"]["network"!~"^[in]wn$"];
    );
    out tags geom;
    relation["route"="hiking"]["name"]["network"~"^[in]wn$"];
    out tags geom(${box(bounds)});
    (
      node["highway"="trailhead"];
      node["natural"~"^(peak|volcano)$"]["name"];
      nwr["waterway"="waterfall"]["name"];
      nwr["natural"="water"]["name"];
    );
    out tags center;`,
    { signal, timeoutMs: SOON_MS },
  ).catch(insteadOf(() => fetchElementsAround(at)));
  return parseArea(elements);
}

/**
 * Paths around a place that need climbing skills: alpine grades of the Swiss scale, via ferratas,
 * and routes over glaciers. They look like any other path on the map tiles.
 */
export async function fetchClimbingPaths(at: Coordinates, signal?: AbortSignal): Promise<Line[]> {
  const elements = await query(
    `[bbox:${box(boundsAround(at, TRAIL_RADIUS_M + 1000))}];
    (
      way["highway"]["sac_scale"~"alpine_hiking$"];
      way["highway"="via_ferrata"];
      way["highway"]["glacier"="yes"];
      way["highway"]["climbing"];
      way["highway"~"^(path|footway)$"]["trail_visibility"~"^(horrible|no)$"];
    );
    out tags geom;`,
    { signal, patienceMs: DETAILS_PATIENCE_MS },
  );
  return elements.map(({ geometry }) => toLine(geometry));
}

const ROAD_REACH_M = 14_000;

/** Named roads around a place, each with all of its parts. */
export async function fetchRoads(
  at: Coordinates,
  signal?: AbortSignal,
): Promise<{ name: string; lines: Line[] }[]> {
  const elements = await query(
    `[bbox:${box(boundsAround(at, ROAD_REACH_M))}];
    way["highway"~"^(primary|secondary|tertiary|unclassified|residential|service|track)$"]["name"];
    out tags geom;`,
    { signal, patienceMs: PATIENCE_MS },
  );
  const byName = new Map<string, Line[]>();
  for (const { tags, geometry } of elements) {
    byName.set(tags.name, [...(byName.get(tags.name) ?? []), toLine(geometry)]);
  }
  return [...byName].map(([name, lines]) => ({ name, lines }));
}

export function parseArea(elements: Element[]): TrailArea {
  const ways = elements.filter((e) => e.type === "way" && e.geometry && e.tags.highway);
  const relations = elements.filter((e) => e.type === "relation" && e.tags.route === "hiking");
  return {
    trails: [
      ...relations.flatMap((relation) => toRouteTrail(relation) ?? []),
      ...assembleTrails(ways.map(toNamedWay)),
    ].sort((a, b) => b.length - a.length),
    facilities: elements.flatMap((element) => toFacility(element) ?? []),
  };
}

/**
 * The full trail and what lies along it. An area search only returns the ways inside its box, so
 * the rest of the trail is looked up by name and joined on.
 */
export async function fetchTrailDetails(
  trail: Trail,
  signal?: AbortSignal,
): Promise<{ trail: Trail; facilities: Facility[] }> {
  const bounds = boundsOf(trail.lines);
  const name = trail.name.replace(/["\\]/g, "\\$&");
  const wanted = [...new Set(FACILITY_TAGS.map(([key]) => key))].map((key) => {
    const values = FACILITY_TAGS.filter(([k]) => k === key).map(([, value]) => value);
    return `nwr.nearby["${key}"~"^(${values.join("|")})$"];`;
  });
  // Route relations are already complete, so only ways need their neighbours.
  const reach = box(padBounds(bounds, COMPLETION_REACH_M));
  const isOwn = isWholeHike(trail);
  // A route of one's own has no tags, so those of the paths below it are read instead.
  const rest = trail.id.startsWith("w")
    ? `way[${PATHS}]["name"="${name}"](${reach});`
    : isOwn
      ? `way[${PATHS}](${box(padBounds(bounds, PATH_REACH_M))});`
      : "";
  const elements = await query(
    `;
    (${rest});
    out tags geom;
    nwr(${box(padBounds(bounds, FACILITY_REACH_M))})->.nearby;
    (${wanted.join("")}way.nearby[${PATHS}]["bridge"];);
    out tags center;`,
    { signal, patienceMs: DETAILS_PATIENCE_MS },
  ).catch(insteadOf(() => fetchElements(tilesFor(trail.lines.flat(), 0))));
  const facilities = elements.flatMap((element) => toFacility(element) ?? []);
  if (isOwn) {
    const ways = elements.filter((e) => e.type === "way" && e.geometry && e.tags.highway);
    return { trail: describeOwn(trail, ways.map(toNamedWay)), facilities };
  }
  const found = parseArea(elements);
  const complete = found.trails.find((other) => sharesSection(other, trail)) ?? trail;
  return {
    trail: complete === trail ? trail : { ...complete, id: trail.id },
    facilities,
  };
}

/** Points from the tiles are rounded, so they lie beside the path rather than on it. */
const SAME_PATH_M = 4;

function sharesSection(a: Trail, b: Trail): boolean {
  return b.lines[0]
    .slice(0, 3)
    .every((point) => a.lines.some((line) => nearestOnLine(point, line).distance < SAME_PATH_M));
}

/** For questions that `fetchElementsAround` can answer as well. */
export const queryPlaces = (body: string, signal?: AbortSignal) =>
  query(body, { signal, timeoutMs: SOON_MS });

/** Named trails and places within a few kilometres, from the map tiles. */
export const fetchElementsAround = ({ longitude, latitude }: Coordinates) =>
  fetchElements(tilesFor([[longitude, latitude]], TILE_MARGIN));

/** Metres in every direction that `fetchElementsAround` is sure to cover. */
export const reachAround = ({ latitude }: Coordinates) => tileReach(TILE_MARGIN, latitude);

/** Only a server that fails is replaced. Someone who has left the page wants nothing any more. */
const insteadOf =
  (other: () => Promise<Element[]>) =>
  (error: unknown): Promise<Element[]> => {
    if (error instanceof SourceError) return other();
    throw error;
  };

interface QueryOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  patienceMs?: number;
}

async function query(
  body: string,
  { signal, timeoutMs = (QUERY_SECONDS + 5) * 1000, patienceMs = 0 }: QueryOptions,
): Promise<Element[]> {
  const settings = `[out:json][timeout:${QUERY_SECONDS}]`;
  const data = `${settings}${body}`.replace(/\s*\n\s*/g, "");
  const result = await getJson(`${SERVER}?data=${encodeURIComponent(data)}`, responseSchema, {
    source: SOURCE,
    signal,
    timeoutMs,
    retries: 0,
    patienceMs,
    keepMs: WEEK_MS,
  });
  // A query that ran out of time still answers with HTTP 200.
  if (result.remark?.includes("error")) {
    throw new SourceError(SOURCE, "took too long to answer. Try again in a minute.");
  }
  return result.elements;
}

const toLine = (geometry: Element["geometry"] = []): Line =>
  geometry.flatMap((point): Line => (point ? [[point.lon, point.lat]] : []));

const toNamedWay = (element: Element): NamedWay => ({
  id: element.id,
  name: element.tags.name,
  line: toLine(element.geometry),
  tags: element.tags,
});

function toRouteTrail(relation: Element): Trail | null {
  const lines = (relation.members ?? [])
    .filter((member) => member.type === "way")
    .map((member) => toLine(member.geometry))
    .filter((line) => line.length > 1);
  if (lines.length === 0) return null;
  const trail = createTrail(`r${relation.id}`, relation.tags.name, lines, [relation.tags]);
  // Long-distance trails are cut at the edge of the search, as the whole would span a country.
  return /^[in]wn$/.test(relation.tags.network ?? "") ? { ...trail, isPart: true } : trail;
}

function toFacility({ type, id, tags, lat, lon, center }: Element): Facility | null {
  const kind = isBridge(tags)
    ? "bridge"
    : FACILITY_TAGS.find(([key, value]) => tags[key] === value)?.[2];
  const position = center ?? (lat !== undefined && lon !== undefined ? { lat, lon } : null);
  if (!kind || !position || (NAME_REQUIRED.has(kind) && !tags.name)) return null;
  // Car parks and toilets behind a barrier are no use to a hiker.
  if (tags.access === "private" || tags.access === "no") return null;
  const elevation = Number.parseFloat(tags.ele ?? "");
  return {
    id: `${type[0]}${id}`,
    website: tags.website ?? tags["contact:website"] ?? null,
    phone: tags.phone ?? tags["contact:phone"] ?? null,
    kind,
    name: tags.name ?? null,
    position: [position.lon, position.lat],
    elevation: Number.isFinite(elevation) ? elevation : null,
    drinkable:
      kind === "water"
        ? tags.drinking_water !== "no"
        : tags.drinking_water
          ? tags.drinking_water === "yes"
          : null,
  };
}
