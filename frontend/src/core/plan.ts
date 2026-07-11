/** Combines route, forecast and daylight into one plan for a day. */

import {
  checkpoints,
  walkingHours,
  type Checkpoint,
  type Pace,
  type ProfilePoint,
} from "./hike.ts";
import { bestWindow, assess, type Suitability } from "./suitability.ts";
import { HOUR_MS, hourAt, type Day, type Forecast, type Hour } from "./weather.ts";

/** Longer than this is a multi-day trip, which one weather window cannot describe. */
export const LONGEST_DAY_HOURS = 14;
const FINISH_BEFORE_SUNSET_MS = HOUR_MS / 2;

export interface RoutePoint {
  along: number;
  forecast: Forecast;
}

export interface PlanInput {
  profile: ProfilePoint[];
  pace: Pace;
  /** Forecasts at points along the route, in walking order. */
  points: RoutePoint[];
  /** Worst conditions along the route, hour by hour. */
  worst: Hour[];
  day: Day;
  /** Chosen start, or null to find the best one. */
  start: number | null;
  now: number;
}

export interface PlanStop extends Checkpoint {
  time: number;
  hour: Hour | null;
}

export interface Plan {
  hours: number;
  start: number;
  finish: number;
  suitability: Suitability | null;
  stops: PlanStop[];
  /** Turn back by now if you have not reached the far point, to be out before dark. */
  turnAround: number | null;
  finishesAfterDark: boolean;
}

/** Midnight to midnight would allow night walking, so polar days fall back to waking hours. */
export function daylight(day: Day, utcOffsetSeconds: number): { from: number; to: number } {
  const midnight = Date.parse(`${day.date}T00:00:00Z`) - utcOffsetSeconds * 1000;
  return {
    from: day.sunrise ?? midnight + 7 * HOUR_MS,
    to: day.sunset ?? midnight + 19 * HOUR_MS,
  };
}

export function makePlan(input: PlanInput): Plan | null {
  const { profile, pace, points, worst, day, now } = input;
  const walked = walkingHours(profile, pace);
  const hours = walked[walked.length - 1];
  const light = daylight(day, points[0].forecast.utcOffsetSeconds);
  const latest = light.to - FINISH_BEFORE_SUNSET_MS;

  let start = input.start;
  if (start === null) {
    if (hours > LONGEST_DAY_HOURS) return null;
    const wholeHours = Math.max(1, Math.ceil(hours));
    const best = bestWindow(
      worst,
      wholeHours,
      Math.max(floorHour(light.from), floorHour(now)),
      // The last hour of the window may run into dusk, but the walk itself will not.
      latest + (wholeHours - hours) * HOUR_MS,
    );
    if (!best) return null;
    // The window begins on the hour, which can be before sunrise or already over.
    start = Math.max(best.start, light.from, now);
    if (start + hours * HOUR_MS > latest) return null;
  }
  const finish = start + hours * HOUR_MS;
  const during = worst.filter((hour) => hour.time + HOUR_MS > start && hour.time < finish);
  const stops = checkpoints(profile, walked).map((checkpoint) => {
    const time = start + checkpoint.hours * HOUR_MS;
    const nearest = points.reduce((a, b) =>
      Math.abs(b.along - checkpoint.point.along) < Math.abs(a.along - checkpoint.point.along)
        ? b
        : a,
    );
    return { ...checkpoint, time, hour: hourAt(nearest.forecast.hours, time) };
  });
  return {
    hours,
    start,
    finish,
    suitability: assess(during),
    stops,
    turnAround: turnAroundTime(profile, walked, latest),
    finishesAfterDark: finish > light.to,
  };
}

const floorHour = (time: number) => Math.floor(time / HOUR_MS) * HOUR_MS;

/** Only meaningful for a walk out and back: the latest time to still be heading out. */
function turnAroundTime(profile: ProfilePoint[], walked: number[], latest: number): number | null {
  const [first, last] = [profile[0], profile[profile.length - 1]];
  const middle = (profile.length - 1) / 2;
  const returnsSameWay =
    Number.isInteger(middle) &&
    first.position.join() === last.position.join() &&
    profile[middle - 1]?.position.join() === profile[middle + 1]?.position.join();
  if (!returnsSameWay) return null;
  return latest - (walked[walked.length - 1] - walked[middle]) * HOUR_MS;
}
