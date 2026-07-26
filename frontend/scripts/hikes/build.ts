/**
 * Works out the famous hikes of hikes.json from trailhead to goal along mapped paths, and compares
 * each with its published distance. Run with `npm run hikes`, or `npm run hikes -- half-dome` to
 * work out some of them again and keep the rest.
 */

import { readFileSync, writeFileSync } from "node:fs";

import sharp from "sharp";

import {
  boundsOf, distance, lineLength, padBounds, simplify, type Line, type Position,
} from "../../src/core/geo.ts"; // prettier-ignore
import {
  PACES,
  measureClimb,
  profilePositions,
  toProfile,
  walkingHours,
  wholeWalk,
} from "../../src/core/hike.ts";
import { PathNetwork, type PathPiece } from "../../src/core/network.ts";
import { fetchElevations } from "../../src/data/terrain.ts";

interface Listed {
  id: string;
  name: string;
  area: string;
  /** Part of the world, for choosing between them. */
  region: string;
  shape: "return" | "loop" | "oneway";
  /** Distance in all in miles, as published by whoever manages the trail, and where. */
  miles?: number;
  source?: string;
  /** Other names people search for. */
  also?: string[];
  photo: string;
  /** Checked against whoever manages the trail. */
  permit?: object;
  gear?: [item: string, why: string][];
  /** Checked by eye to show the hike. */
  picture?: object;
  points: [latitude: number, longitude: number][];
}

const MILE_M = 1609.344;
/** Published figures are rounded and measured in different ways. */
const TOLERANCE = 0.13;
const SNAP_M = 450;
const MARGIN_M = 1800;
const DETAIL_M = 2.5;

const OVERPASS = ["https://overpass.private.coffee/api/interpreter"]; // prettier-ignore
const PAUSE_MS = 2500;

/** The heights the app itself reads, unpacked without a browser. */
const readTile = async (url: string): Promise<Uint8ClampedArray> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error("the terrain could not be loaded");
  const pixels = await sharp(Buffer.from(await response.arrayBuffer())).ensureAlpha().raw().toBuffer(); // prettier-ignore
  return new Uint8ClampedArray(pixels);
};

/** Length, climb and time of the whole walk, worked out the way the trail page does it. */
async function measure(line: Line, shape: Listed["shape"]) {
  const places = profilePositions(line);
  const heights = await fetchElevations(
    places.map(({ position }) => position),
    readTile,
  );
  const walk = wholeWalk(toProfile(places, heights), shape);
  return {
    length: Math.round(walk[walk.length - 1].along),
    gain: Math.round(measureClimb(walk).gain),
    hours: Number(walkingHours(walk, PACES.steady).at(-1)!.toFixed(2)),
  };
}

/** Every path of an area in full detail. Map tiles smooth out switchbacks, which shortens them. */
async function fetchPaths(points: Position[]): Promise<PathNetwork> {
  const { south, west, north, east } = padBounds(boundsOf([points]), MARGIN_M);
  const box = [south, west, north, east].map((value) => value.toFixed(4)).join();
  const query = `[out:json][timeout:40];way["highway"~"^(path|footway|steps|track|bridleway|pedestrian|service|residential|unclassified|cycleway)$"](${box});out tags geom;`;
  for (const server of OVERPASS) {
    const response = await fetch(`${server}?data=${encodeURIComponent(query)}`, {
      headers: { "User-Agent": "place-index-build/1.0" },
    }).catch(() => null);
    if (!response?.ok) continue;
    const { elements } = (await response.json()) as {
      elements: { tags: Record<string, string>; geometry: { lat: number; lon: number }[] }[];
    };
    const pieces = elements.map(({ tags, geometry }): PathPiece => ({
      kind: /^(service|residential|unclassified)$/.test(tags.highway) ? "road" : "trail",
      line: geometry.map(({ lat, lon }): Position => [lon, lat]),
    }));
    return new PathNetwork(pieces);
  }
  throw new Error("the map data could not be loaded");
}

const listed = JSON.parse(readFileSync("scripts/hikes/hikes.json", "utf8")) as Listed[];
const only = process.argv.slice(2);
const OUTPUT = "public/data/hikes.json";
const kept = new Map<string, object>();
if (only.length > 0) {
  const before = JSON.parse(readFileSync(OUTPUT, "utf8")) as { id: string }[];
  for (const hike of before) kept.set(hike.id, hike);
}
for (const hike of listed.filter(({ id }) => only.length === 0 || only.includes(id))) {
  const points = hike.points.map(([latitude, longitude]): Position => [longitude, latitude]);
  try {
    const network = await fetchPaths(points);
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const spots = points.map((point, i) => {
      const spot = network.snap(point, SNAP_M, "trail") ?? network.snap(point, SNAP_M);
      if (!spot) throw new Error(`point ${i + 1} is not near a path`);
      return spot;
    });
    const line: Line = [];
    for (let i = 1; i < spots.length; i++) {
      const leg = network.route(spots[i - 1], spots[i]);
      if (!leg) throw new Error(`no way from point ${i} to ${i + 1}`);
      line.push(...(line.length ? leg.slice(1) : leg));
    }
    const miles = (lineLength(line) * (hike.shape === "return" ? 2 : 1)) / MILE_M;
    const off = hike.miles ? miles / hike.miles - 1 : 0;
    const gaps = spots.map((spot, i) => Math.round(distance(points[i], spot.position)));
    const isGood = Math.abs(off) <= TOLERANCE;
    console.log(
      isGood ? "ok " : "OFF",
      hike.id.padEnd(34),
      `${miles.toFixed(1)} mi, published ${hike.miles ?? "-"}`.padEnd(30),
      `${(off * 100).toFixed(0)}%`.padStart(5),
      `snapped ${gaps.join(", ")} m`,
    );
    if (!isGood) continue;
    kept.set(hike.id, {
      id: hike.id,
      line: simplify(line, DETAIL_M).map((at) => at.map((value) => Number(value.toFixed(5)))),
    });
  } catch (error) {
    console.log("ERR", hike.id.padEnd(34), error instanceof Error ? error.message : error);
  }
}
const inOrder: object[] = [];
for (const hike of listed) {
  const { line } = (kept.get(hike.id) ?? {}) as { line?: Line };
  if (!line) continue;
  // The points only served to find the way.
  inOrder.push({ ...hike, points: undefined, ...(await measure(line, hike.shape)), line });
}
writeFileSync(OUTPUT, JSON.stringify(inOrder));
console.log(`${inOrder.length} of ${listed.length} written`);
