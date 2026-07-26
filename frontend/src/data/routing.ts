/** Finding the way along mapped paths for routes that someone draws. */

import { distance, nearestOnLine, type Line, type Position } from "@/core/geo";
import { MAX_TILES, fetchHighways, fetchNetwork, tileCount, tilesFor } from "./paths";

/** A pin that stands this close to a path is on it. */
const ON_PATH_M = 30;

export interface LegPart {
  line: Line;
  /** False where no path is mapped, so the line there is only a direction. */
  onTrail: boolean;
}

export interface Leg {
  parts: LegPart[];
  /** Why part of the leg is not on a path, if it is not. */
  problem: "far" | "off-trail" | "gap" | null;
}

/** The search widens until a trail is found: how far around, in tiles of about 2 km. */
const RINGS = [0.4, 1, 2.2];
const EARTH_M = 40_075_016;
/** In a town a road close by is meant, rather than a trail on the far side of it. */
const [CLOSE_TRAIL_M, CLOSE_ROAD_M] = [1200, 350];

/** The closest place on a trail, looking up to about 4 km around. Null when there is none. */
export async function snapToTrail(position: Position): Promise<Position | null> {
  const tileWidth = (EARTH_M * Math.cos((position[1] * Math.PI) / 180)) / 2 ** 14;
  for (const ring of RINGS) {
    const network = await fetchNetwork(tilesFor([position], ring));
    const trail = network.snap(position, ring * tileWidth, "trail");
    if (trail && trail.distance < CLOSE_TRAIL_M) return trail.position;
    const road = network.snap(position, CLOSE_ROAD_M, "road");
    if (road ?? trail) return (road ?? trail)!.position;
  }
  return null;
}

/** Joins the parts of all legs into one line, without repeating the points where they meet. */
export const joinLegs = (legs: (Leg | null)[]): Line =>
  legs
    .flatMap((leg) => leg?.parts.flatMap(({ line }) => line) ?? [])
    .filter((point, index, all) => {
      const previous = all[index - 1];
      return !previous || previous[0] !== point[0] || previous[1] !== point[1];
    });

const ROAD_ACCESS_M = 350;

/** Which ends of a trail lie close to a road. */
export async function roadAccess(route: Line): Promise<{ start: boolean; end: boolean }> {
  const isReached = async (at: Position) => {
    const range = tilesFor([at], 0.2);
    const [network, highways] = await Promise.all([fetchNetwork(range), fetchHighways(range)]);
    return (
      network.snap(at, ROAD_ACCESS_M, "road") !== null ||
      highways.some((line) => nearestOnLine(at, line).distance < ROAD_ACCESS_M)
    );
  };
  const [start, end] = await Promise.all([isReached(route[0]), isReached(route[route.length - 1])]);
  return { start, end };
}
