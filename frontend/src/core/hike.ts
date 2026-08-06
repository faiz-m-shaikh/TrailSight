/** Elevation profile, walking time, and where you will be at each hour of a hike. */

import { lineLength, resample, type Line, type Position } from "./geo.ts";
import type { Shape } from "./trail.ts";

export interface ProfilePoint {
  along: number;
  elevation: number;
  position: Position;
}

export interface Climb {
  gain: number;
  loss: number;
  min: number;
  max: number;
  /** Steepest average grade over about 200 m, in percent. */
  steepest: number;
}

/** How someone walks. */
export interface Pace {
  /** Kilometres an hour on level ground, without breaks. */
  speed: number;
  /** Minutes of rest in every hour on the way. */
  rest: number;
  /** Minutes at the highest point. */
  stop: number;
}

export const PACES = {
  relaxed: { speed: 3.7, rest: 9, stop: 0 },
  steady: { speed: 4.4, rest: 8, stop: 0 },
  fast: { speed: 5.1, rest: 4, stop: 0 },
} satisfies Record<string, Pace>;
export type PaceName = keyof typeof PACES;

/** The ranges that a person can choose from. */
export const PACE_LIMITS = {
  speed: { min: 2, max: 7, step: 0.1 },
  rest: { min: 0, max: 25, step: 1 },
  stop: { min: 0, max: 120, step: 10 },
} satisfies Record<keyof Pace, { min: number; max: number; step: number }>;

/** The preset that someone walks at, whatever time they spend at the top. */
export const paceName = ({ speed, rest }: Pace): PaceName | null =>
  (Object.keys(PACES) as PaceName[]).find(
    (name) => PACES[name].speed === speed && PACES[name].rest === rest,
  ) ?? null;

const SAMPLE_SPACING_M = 40;
const MAX_SAMPLES = 300;
/** Smaller changes between samples are mostly noise in the terrain data. */
const CLIMB_THRESHOLD_M = 5;
const STEEP_WINDOW_M = 200;

export function profilePositions(route: Line): { along: number; position: Position }[] {
  const count = Math.round(lineLength(route) / SAMPLE_SPACING_M);
  return resample(route, Math.min(Math.max(count, 2), MAX_SAMPLES));
}

/** Trails steeper than this are ladders. On a map it nearly always means a cliff beside the path. */
const STEEPEST_PATH = 0.55;

/**
 * Heights along a route, cleaned of what a path cannot do. Where a trail runs along an edge, height
 * data often gives the foot of the cliff instead, which would add hundreds of metres of climbing.
 */
export function toProfile(
  places: { along: number; position: Position }[],
  heights: number[],
): ProfilePoint[] {
  const middle = (index: number) => {
    const around = heights.slice(Math.max(index - 2, 0), index + 3).toSorted((a, b) => a - b);
    return around[Math.floor(around.length / 2)];
  };
  const isEnd = (index: number) => index === 0 || index === heights.length - 1;
  const calm = heights.map((height, index) => (isEnd(index) ? height : middle(index)));
  const limit = (order: number[]) => {
    const limited = [...calm];
    for (let i = 1; i < order.length; i++) {
      const [here, before] = [order[i], order[i - 1]];
      const most = Math.abs(places[here].along - places[before].along) * STEEPEST_PATH;
      limited[here] = Math.min(
        Math.max(calm[here], limited[before] - most),
        limited[before] + most,
      );
    }
    return limited;
  };
  const order = places.map((_, index) => index);
  const [forward, backward] = [limit(order), limit(order.toReversed())];
  return places.map((place, i) => ({ ...place, elevation: (forward[i] + backward[i]) / 2 }));
}

export function measureClimb(profile: ProfilePoint[]): Climb {
  let [gain, loss, steepest] = [0, 0, 0];
  let anchor = profile[0].elevation;
  let windowStart = 0;
  profile.forEach((point, index) => {
    const change = point.elevation - anchor;
    if (Math.abs(change) >= CLIMB_THRESHOLD_M) {
      if (change > 0) gain += change;
      else loss -= change;
      anchor = point.elevation;
    }
    while (point.along - profile[windowStart].along > STEEP_WINDOW_M && windowStart < index - 1) {
      windowStart += 1;
    }
    const run = point.along - profile[windowStart].along;
    if (run >= STEEP_WINDOW_M / 2) {
      const rise = Math.abs(point.elevation - profile[windowStart].elevation);
      steepest = Math.max(steepest, (rise / run) * 100);
    }
  });
  const elevations = profile.map((point) => point.elevation);
  return { gain, loss, min: Math.min(...elevations), max: Math.max(...elevations), steepest };
}

/** The same route walked back to its start. */
export function thereAndBack(profile: ProfilePoint[]): ProfilePoint[] {
  const total = profile[profile.length - 1].along;
  const back = [...profile]
    .reverse()
    .slice(1)
    .map((point) => ({ ...point, along: 2 * total - point.along }));
  return [...profile, ...back];
}

/** The whole walk, from setting off to being done. */
export const wholeWalk = (profile: ProfilePoint[], shape: Shape): ProfilePoint[] =>
  shape === "return" ? thereAndBack(profile) : profile;

const highestOf = (profile: ProfilePoint[]) =>
  profile.reduce((best, point, i) => (point.elevation > profile[best].elevation ? i : best), 0);

/** Tobler's hiking function, as a share of the speed on level ground. */
const slowdown = (slope: number) => Math.exp(-3.5 * (Math.abs(slope + 0.05) - 0.05));

/** Hours from the start to each profile point, with breaks. */
export function walkingHours(profile: ProfilePoint[], pace: Pace): number[] {
  const withRest = 60 / (60 - pace.rest);
  const top = highestOf(profile);
  let hours = 0;
  return profile.map((point, index) => {
    if (index > 0) {
      const previous = profile[index - 1];
      const run = point.along - previous.along;
      const slope = run === 0 ? 0 : (point.elevation - previous.elevation) / run;
      hours += (run / 1000 / (pace.speed * slowdown(slope))) * withRest;
      if (index === top + 1) hours += pace.stop / 60;
    }
    return hours;
  });
}

export interface Checkpoint {
  hours: number;
  point: ProfilePoint;
  label: "Start" | "High point" | "Finish" | null;
}

/** The start, each full hour, the high point and the finish, in walking order. */
export function checkpoints(profile: ProfilePoint[], hours: number[]): Checkpoint[] {
  const last = profile.length - 1;
  const highest = highestOf(profile);
  const labels = new Map<number, Checkpoint["label"]>([
    [highest, "High point"],
    [0, "Start"],
    [last, "Finish"],
  ]);
  for (let hour = 1; hour < hours[last]; hour++) {
    const index = hours.findIndex((h) => h >= hour);
    // An hour mark right next to a named point would only repeat it.
    const nearNamed = [0, highest, last].some((named) => Math.abs(hours[named] - hour) < 0.35);
    if (!nearNamed && !labels.has(index)) labels.set(index, null);
  }
  return [...labels]
    .sort(([a], [b]) => a - b)
    .map(([index, label]) => ({ hours: hours[index], point: profile[index], label }));
}

/** Rule of thumb: half a litre an hour, up to a litre in heat. */
export function waterNeeded(hours: number, warmest: number | null): number {
  const perHour = warmest === null || warmest < 20 ? 0.5 : warmest < 28 ? 0.7 : 1;
  return Math.max(0.5, Math.round(hours * perHour * 2) / 2);
}
