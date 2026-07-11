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
