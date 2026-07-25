/** The notable places along a route, named for whoever follows it on a watch or phone. */

import { distance, lineLength, nearestOnLine, type Line, type Position } from "./geo.ts";
import type { GpxWaypoint } from "./gpx.ts";
import type { ProfilePoint } from "./hike.ts";
import type { NamedPoint, Shape } from "./trail.ts";

/** A place beside the route, as the map data describes it. */
export interface Landmark {
  kind: string;
  name: string | null;
  position: Position;
}

/** Symbol names that Garmin devices know, and other apps too. */
const SYMBOLS: Record<string, string> = {
  trailhead: "Trail Head", parking: "Parking Area", water: "Drinking Water", spring: "Water Source",
  toilets: "Restroom", shelter: "Lodge", campsite: "Campground", picnic: "Picnic Area",
  viewpoint: "Scenic Area", peak: "Summit", waterfall: "Waterfall", lake: "Lake", bridge: "Bridge",
  ford: "Water Hazard", information: "Information",
}; // prettier-ignore
/** Only worth a point on a small screen when they have a name of their own. */
const NAME_NEEDED = new Set(["bridge", "information", "lake", "peak", "picnic", "viewpoint"]);
const [REACH_M, PEAK_REACH_M, SAME_PLACE_M] = [250, 120, 60];
/** Car parks along a road that the trail follows are only of use at its ends. */
const PARKING_REACH_M = 400;

interface Sources {
  route: Line;
  profile: ProfilePoint[];
  shape: Shape;
  landmarks: Landmark[];
  /** What to call a kind of place without a name. */
  names: Record<string, string>;
  own: NamedPoint[];
}

/** In walking order. Points that someone named come first where two share a spot. */
export function waypointsAlong(sources: Sources): (GpxWaypoint & { along: number })[] {
  const { route, profile, shape, landmarks, names, own } = sources;
  const [first, last] = [route[0], route[route.length - 1]];
  const top =
    profile.length > 0 ? profile.reduce((a, b) => (b.elevation > a.elevation ? b : a)) : null;
  const place = (name: string, symbol: string, position: Position, along?: number) => ({
    name, symbol, position, along: along ?? nearestOnLine(position, route).along,
  }); // prettier-ignore
  const total = lineLength(route);

  const isUseful = ({ kind, name, position }: Landmark) => {
    // A bridge on the map carries the name of its path, which would only confuse.
    if (kind === "bridge") return /bridge/i.test(name ?? "");
    if (kind !== "parking") return true;
    return [first, last].some((end) => distance(end, position) < PARKING_REACH_M);
  };

  const wanted = [
    ...own.map(({ name, position }) => place(name, "Flag, Blue", position)),
    place("Start", "Trail Head", first, 0),
    ...landmarks
      .filter((spot) => spot.kind in SYMBOLS && (spot.name || !NAME_NEEDED.has(spot.kind)))
      .filter(isUseful)
      .filter(
        ({ kind, position }) =>
          nearestOnLine(position, route).distance < (kind === "peak" ? PEAK_REACH_M : REACH_M),
      )
      .map(({ kind, name, position }) => place(name ?? names[kind], SYMBOLS[kind], position)),
    ...(top ? [place("Highest point", "Summit", top.position, top.along)] : []),
    ...(shape === "loop"
      ? []
      : [place(shape === "return" ? "Turn back here" : "Finish", "Flag, Red", last, total)]),
  ];
  const kept: typeof wanted = [];
  for (const point of wanted) {
    const isRepeat = kept.some(
      (other) =>
        distance(other.position, point.position) < SAME_PLACE_M &&
        (other.symbol === point.symbol || other.symbol === "Flag, Blue" || /^(Highest|Turn|Finish)/.test(point.name)), // prettier-ignore
    );
    if (!isRepeat) kept.push(point);
  }
  return kept.sort((a, b) => a.along - b.along);
}
