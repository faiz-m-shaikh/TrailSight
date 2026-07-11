/** What the ground is probably like on a day: dry, muddy, snowy or icy. An estimate, not a report. */

import { DAY_MS } from "./weather.ts";

/** Hour by hour at one place, from a few days ago to the days ahead. */
export interface GroundSeries {
  elevation: number;
  hours: {
    time: number;
    /** Centimetres on the ground. */
    snowDepth: number | null;
    /** Millimetres of rain. */
    rain: number | null;
    temperature: number | null;
  }[];
}

export type GroundLevel = "good" | "care" | "gear";

export interface GroundState {
  level: GroundLevel;
  title: string;
  advice: string;
  /** Centimetres of snow at the lowest and highest place. */
  snow: [low: number, high: number] | null;
  /** Millimetres of rain in the three days before. */
  rain: number;
}

const RECENT_MS = 3 * DAY_MS;
const [DUSTING_CM, TRACTION_CM, SNOWSHOE_CM] = [1, 3, 25];
const [WET_MM, MUDDY_MM] = [5, 18];

export function groundOn(places: GroundSeries[], morning: number): GroundState | null {
  if (places.length === 0) return null;
  const [low, high] = [
    places.reduce((a, b) => (b.elevation < a.elevation ? b : a)),
    places.reduce((a, b) => (b.elevation > a.elevation ? b : a)),
  ];
  const snowAt = ({ hours }: GroundSeries) =>
    hours.findLast(({ time, snowDepth }) => time <= morning && snowDepth !== null)?.snowDepth ?? null; // prettier-ignore
  const before = low.hours.filter(({ time }) => time > morning - RECENT_MS && time <= morning);
  if (before.length === 0) return null;
  const rain = before.reduce((sum, hour) => sum + (hour.rain ?? 0), 0);
  const [snowLow, snowHigh] = [snowAt(low), snowAt(high)];
  const snow: GroundState["snow"] =
    snowLow === null || snowHigh === null ? null : [Math.min(snowLow, snowHigh), Math.max(snowLow, snowHigh)]; // prettier-ignore
  const deepest = snow?.[1] ?? 0;
  const temperatures = before.flatMap(({ temperature }) => temperature ?? []);
  // Water that thaws or falls by day and freezes at night turns into ice on the path.
  const isRefrozen =
    Math.min(...temperatures) < -1 && (Math.max(...temperatures) > 2 || rain > WET_MM);
  const facts = { snow, rain };

  if (deepest >= SNOWSHOE_CM) {
    return { ...facts, level: "gear", title: "Deep snow likely", advice: "Expect to need snowshoes or a packed track, and much more time." }; // prettier-ignore
  }
  if (deepest >= TRACTION_CM) {
    const isOnlyHigh = snow![0] < DUSTING_CM;
    return { ...facts, level: "gear", title: isOnlyHigh ? "Snow likely higher up" : "Snow on the trail likely", advice: "Bring traction for your shoes. The path can be hard to find." }; // prettier-ignore
  }
  if (isRefrozen && (rain > WET_MM || deepest >= DUSTING_CM)) {
    return { ...facts, level: "gear", title: "Icy patches likely", advice: "Wet ground has frozen. Bring traction and take care in the shade." }; // prettier-ignore
  }
  if (deepest >= DUSTING_CM) {
    return { ...facts, level: "care", title: "A dusting of snow", advice: "Rock and roots will be slippery." }; // prettier-ignore
  }
  if (rain >= MUDDY_MM) {
    return { ...facts, level: "care", title: "Muddy ground likely", advice: "Wear boots that can get wet, and walk through mud rather than around it." }; // prettier-ignore
  }
  if (rain >= WET_MM) {
    return { ...facts, level: "care", title: "Damp ground", advice: "Some mud and slippery rock after recent rain." }; // prettier-ignore
  }
  return { ...facts, level: "good", title: "Mostly dry ground", advice: "Little rain in the days before, and no snow." }; // prettier-ignore
}
