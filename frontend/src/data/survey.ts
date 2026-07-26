/** Everything measured along a trail: heights, which end people start from, and how to reach it. */

import { distance, type Line } from "@/core/geo";
import { profilePositions, toProfile, type ProfilePoint } from "@/core/hike";
import { roadAccess } from "./routing";
import { fetchElevations } from "./terrain";

/** Ends that differ by less than this say nothing about where a hike starts. */
const CLEARLY_LOWER_M = 30;

export interface Survey {
  /** Runs from the end where people set off. */
  route: Line;
  profile: ProfilePoint[];
  /** No road leads to either end, so the way there comes on top. */
  isRemote: boolean;
}

/** `keepDirection` is for routes that someone drew in the order they want to walk them. */
export async function surveyRoute(route: Line, keepDirection = false): Promise<Survey> {
  const places = profilePositions(route);
  const [heights, access] = await Promise.all([
    fetchElevations(places.map(({ position }) => position)),
    // Without the paths nothing is known about roads, so nothing is claimed.
    roadAccess(route).catch(() => null),
  ]);
  const isRemote = access !== null && !access.start && !access.end;
  const isLoop = distance(route[0], route[route.length - 1]) < 150;
  const [first, last] = [heights[0], heights[heights.length - 1]];
  // The end by the road is the start. When both or neither have one, people walk up first.
  const startsAtEnd =
    access && access.start !== access.end ? access.end : first - last > CLEARLY_LOWER_M;
  if (keepDirection || isLoop || !startsAtEnd) {
    return { route, profile: toProfile(places, heights), isRemote };
  }
  const total = places[places.length - 1].along;
  const back = places
    .toReversed()
    .map(({ along, position }) => ({ along: total - along, position }));
  return { route: route.toReversed(), profile: toProfile(back, heights.toReversed()), isRemote };
}
