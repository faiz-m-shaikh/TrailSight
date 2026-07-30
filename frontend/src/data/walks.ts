/**
 * Walks along mapped paths to the sights around a place. In much of the world, the Himalaya for
 * one, paths are on the map but have no name, so there is no trail to list.
 */

import {
  distance, lineLength, nearestOnLine, resample, simplify, toPosition, type Coordinates, type Line, type Position,
} from "@/core/geo"; // prettier-ignore
import type { PathNetwork } from "@/core/network";
import { isUnnamed, type Place, type PlaceKind } from "@/core/place";
import { words } from "@/core/search";
import { createTrail, type Trail } from "@/core/trail";
import { fetchClimbingPaths } from "./overpass";
import { fetchNetwork, tilesFor } from "./paths";
import { loadPlaces } from "./places";
import { fetchElevations } from "./terrain";

/** Tiles in each direction: the most that the network allows. */
const MARGIN = 3;
const [START_REACH_M, GOAL_REACH_M] = [1500, 350];
const [SHORTEST_M, LONGEST_M] = [600, 16_000];
/** A way this much longer than the direct line leads somewhere else first. */
const LONGEST_DETOUR = 5;
const [MOST_TRIED, MOST_SHOWN] = [28, 12];
/** Above this, or this steep for long, it is mountaineering, whatever the map calls it. */
const [HIGHEST_M, STEEPEST, STEEP_STRETCH_M] = [5700, 0.6, 400];
/** Nothing below this can lead that high within a day. */
const HIGH_GROUND_M = 4000;
const ON_PATH_M = 25;
const HEIGHTS_READ = 60;
const GOALS = new Set<PlaceKind>(["mountain", "lake", "waterfall", "landmark", "canyon", "town"]);
const PREFIX = "p-";

export const isWalk = (id: string) => id.startsWith(PREFIX);

const networkAround = (at: Position) => fetchNetwork(tilesFor([at], MARGIN));

function trace(
  network: PathNetwork,
  from: Position,
  to: Position,
): { line: Position[]; length: number } | null {
  const start = network.snap(from, START_REACH_M, "trail") ?? network.snap(from, START_REACH_M);
  const goal = network.snap(to, GOAL_REACH_M);
  const line = start && goal && network.route(start, goal);
  return line ? { line, length: lineLength(line) } : null;
}

function toWalk(name: string, region: string, goal: Position, line: Position[]): Trail {
  const id = `${PREFIX}${goal[1].toFixed(4)}_${goal[0].toFixed(4)}`;
  return {
    ...createTrail(id, name, [simplify(line, 3)], []),
    known: { shape: "return", area: region, photo: name.split(" from ")[0] },
  };
}

/** Whether a line can be walked without climbing. Unknown counts as no. */
export async function isWalkable(line: Position[]): Promise<boolean> {
  const spots = resample(line, HEIGHTS_READ);
  const heights = await fetchElevations(spots.map(({ position }) => position));
  if (Math.max(...heights) > HIGHEST_M) return false;
  return spots.every(({ along }, i) => {
    const next = spots.findIndex((spot) => spot.along - along >= STEEP_STRETCH_M);
    if (next === -1) return true;
    const rise = Math.abs(heights[next] - heights[i]);
    return rise / (spots[next].along - along) < STEEPEST;
  });
}

const touches = (line: Position[], climbs: Line[]) =>
  climbs.some((climb) => {
    const middle = climb[Math.floor(climb.length / 2)];
    return middle !== undefined && nearestOnLine(middle, line).distance < ON_PATH_M;
  });

/** Known sights that paths lead to from here, the best known first. Nothing that needs climbing. */
export async function walksFrom(place: Place): Promise<Trail[]> {
  const from = toPosition(place);
  const [network, places, climbs] = await Promise.all([
    networkAround(from),
    loadPlaces(),
    // Without knowing which paths are climbs, no summit is suggested.
    fetchClimbingPaths(place).catch(() => null),
  ]);
  if (network.isEmpty) return [];
  const isNamed = !isUnnamed(place);
  const seen = new Set([words(place.name).join(" ")]);
  const goals = places
    .filter(
      ({ kind, latitude, longitude }) =>
        GOALS.has(kind) &&
        (climbs !== null || kind !== "mountain") &&
        Math.abs(latitude - place.latitude) < 0.08 &&
        Math.abs(longitude - place.longitude) < 0.12,
    )
    .sort((a, b) => b.fame - a.fame)
    .filter(({ name }) => {
      const key = words(name).join(" ");
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, MOST_TRIED);
  const walks: Trail[] = [];
  for (const goal of goals) {
    const to = toPosition(goal);
    const way = trace(network, from, to);
    if (!way || way.length < SHORTEST_M || way.length > LONGEST_M) continue;
    if (way.length > LONGEST_DETOUR * Math.max(distance(from, to), 300)) continue;
    if (climbs && touches(way.line, climbs)) continue;
    if (!(await isWalkable(way.line))) continue;
    const name = isNamed ? `${goal.name} from ${place.name}` : `Walk to ${goal.name}`;
    walks.push(toWalk(name, goal.region, to, way.line));
    if (walks.length === MOST_SHOWN) break;
  }
  return walks;
}

/** Of the mapped trails, those that go too high to be hikes, such as the ways up Everest. */
export async function climbingRoutes(trails: Trail[]): Promise<Set<string>> {
  const found = new Set<string>();
  const heights = await fetchElevations(trails.map(({ lines }) => lines[0][0]));
  const high = trails.filter((_, i) => heights[i] > HIGH_GROUND_M);
  for (const { id, lines } of high) {
    const spots = resample(lines[0], 12).map(({ position }) => position);
    if (Math.max(...(await fetchElevations(spots))) > HIGHEST_M) found.add(id);
  }
  return found;
}

/** The same walk again, from its id and starting point. */
export async function reopenWalk(id: string, name: string, at: Coordinates): Promise<Trail | null> {
  const [latitude, longitude] = id.slice(PREFIX.length).split("_").map(Number);
  const from = toPosition(at);
  const way = trace(await networkAround(from), from, [longitude, latitude]);
  return way && toWalk(name, "", [longitude, latitude], way.line);
}
