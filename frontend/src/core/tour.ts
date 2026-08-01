/** How a preview moves along a trail: how long it takes and where the camera looks. */

import { bearing, distance, lineLength, turnBetween, type Line, type Position } from "./geo.ts";
import type { ProfilePoint } from "./hike.ts";

const SAMPLES = 480;
/** Longer trails take longer, but not in proportion: 3 km pass in 23 s, 25 km in 42 s. */
const [START_S, PER_ROOT_KM_S, SHORTEST_S, LONGEST_S] = [12, 6, 16, 80];
/** Every trail passes at this pace on the screen, which is what makes it feel fast or slow. */
const PACE_PX = 58;
const [FARTHEST_ZOOM, CLOSEST_ZOOM] = [12.2, 15.3];
/** The camera follows the course of the trail rather than each bend: metres, or a share of it all. */
const [CALM_M, CALM_SHARE] = [260, 0.035];
const [AHEAD_M, AHEAD_SHARE] = [420, 0.06];
/** Tight switchbacks are looked at from closer by. */
const [WINDING, MOST_CLOSER] = [1.7, 1.2];
const WORLD_PX = 512;
const EARTH_M = 40_075_016.686;

export interface Frame {
  center: Position;
  elevation: number;
  /** Counted on past 360, so that turning across north needs no special care. */
  bearing: number;
  zoom: number;
}

export const metresPerPixel = (zoom: number, latitude: number) =>
  (EARTH_M * Math.cos((latitude * Math.PI) / 180)) / (WORLD_PX * 2 ** zoom);

export const previewSeconds = (metres: number) =>
  Math.min(Math.max(START_S + PER_ROOT_KM_S * Math.sqrt(metres / 1000), SHORTEST_S), LONGEST_S);

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Each value becomes the average of those around it. */
function calm(values: number[], reach: number): number[] {
  return values.map((_, i) => {
    // The same reach on both sides, so that the ends stay where they are.
    const side = Math.min(reach, i, values.length - 1 - i);
    return mean(values.slice(i - side, i + side + 1));
  });
}

/** A trail that can be followed bend by bend, with the heights of its profile. */
export class Track {
  readonly length: number;
  private readonly at: number[];

  constructor(
    private readonly line: Line,
    private readonly profile: ProfilePoint[],
  ) {
    let sum = 0;
    this.at = line.map((point, i) => (sum += i > 0 ? distance(line[i - 1], point) : 0));
    this.length = lineLength(line);
  }

  /** Index of the last point of the line before a share of the way. */
  private before(share: number): number {
    const along = Math.min(Math.max(share, 0), 1) * this.length;
    let [low, high] = [0, this.at.length - 2];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.at[middle] <= along) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  positionAt(share: number): Position {
    const along = Math.min(Math.max(share, 0), 1) * this.length;
    const i = this.before(share);
    const [a, b] = [this.line[i], this.line[i + 1]];
    const gap = this.at[i + 1] - this.at[i];
    const t = gap > 0 ? (along - this.at[i]) / gap : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  elevationAt = (share: number): number => pointAt(this.profile, share).elevation;
}

/** Distance and height at a share of the way, eased between the points of a profile. */
export function pointAt(
  profile: ProfilePoint[],
  share: number,
): { along: number; elevation: number } {
  const last = profile.length - 1;
  const along = Math.min(Math.max(share, 0), 1) * profile[last].along;
  let [low, high] = [0, last - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (profile[middle].along <= along) low = middle;
    else high = middle - 1;
  }
  const [a, b] = [profile[low], profile[low + 1]];
  const t = b.along > a.along ? (along - a.along) / (b.along - a.along) : 0;
  return { along, elevation: a.elevation + (b.elevation - a.elevation) * t };
}

/** Where the camera looks at each step. Worked out beforehand, so it never swings or shakes. */
export function planFrames(track: Track): Frame[] {
  const total = track.length;
  const last = SAMPLES - 1;
  const shares = Array.from({ length: SAMPLES }, (_, i) => i / last);
  const points = shares.map((share) => track.positionAt(share));
  const steps = (metres: number, share: number) =>
    Math.max(Math.round((Math.max(metres, total * share) / total) * SAMPLES), 2);
  const reach = steps(CALM_M, CALM_SHARE);
  const twice = (values: number[], over = reach) => calm(calm(values, over), over);
  const xs = twice(points.map(([longitude]) => longitude));
  const ys = twice(points.map(([, latitude]) => latitude));
  const heights = twice(shares.map(track.elevationAt));

  const look = steps(AHEAD_M, AHEAD_SHARE);
  let heading = 0;
  const headings = points.map((_, i) => {
    const [from, to] = [Math.max(i - look, 0), Math.min(i + look, last)];
    const next = bearing([xs[from], ys[from]], [xs[to], ys[to]]);
    heading = i === 0 ? next : heading + turnBetween(heading, next);
    return heading;
  });

  const speed = total / previewSeconds(total);
  const base = Math.log2(metresPerPixel(0, points[0][1]) / (speed / PACE_PX)) || FARTHEST_ZOOM;
  const zooms = points.map((_, i) => {
    const [from, to] = [Math.max(i - look, 0), Math.min(i + look, last)];
    const walked = ((to - from) / last) * total;
    const winding = walked / Math.max(distance(points[from], points[to]), walked / 8);
    const closer = Math.min(Math.max(Math.log2(winding / WINDING), 0), MOST_CLOSER);
    return Math.min(Math.max(base, FARTHEST_ZOOM), CLOSEST_ZOOM) + closer;
  });
  const [calmHeadings, calmZooms] = [twice(headings, look), twice(zooms, look)];
  return points.map((_, i) => ({
    center: [xs[i], ys[i]],
    elevation: heights[i],
    bearing: calmHeadings[i],
    zoom: calmZooms[i],
  }));
}

/** The camera between two steps. */
export function frameAt(frames: Frame[], share: number): Frame {
  const at = Math.min(Math.max(share, 0), 1) * (frames.length - 1);
  const [a, b] = [frames[Math.floor(at)], frames[Math.ceil(at)]];
  const t = at - Math.floor(at);
  const between = (from: number, to: number) => from + (to - from) * t;
  return {
    center: [between(a.center[0], b.center[0]), between(a.center[1], b.center[1])],
    elevation: between(a.elevation, b.elevation),
    bearing: between(a.bearing, b.bearing),
    zoom: between(a.zoom, b.zoom),
  };
}
