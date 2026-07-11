/**
 * Is the weather right for this hike?
 *
 * Mirrors backend/app/algorithms/hiking.py. Both are tested against contracts/hiking.json, so a
 * change to one fails the other's tests until they agree.
 *
 * Each factor maps to 0-100 and blends its average with its worst hour, because one bad hour on
 * a ridge matters more than an average suggests. Hazards cap the total, so good conditions
 * elsewhere cannot hide them. The curves are hiking judgement, not a validated safety model.
 */

import { interpolate } from "./scoring.ts";
import { HOUR_MS, type Hour } from "./weather.ts";

export type FactorId = "temperature" | "wind" | "precipitation" | "visibility" | "cloud_cover";
export type Severity = "caution" | "severe";

export interface Hazard {
  code: string;
  severity: Severity;
  title: string;
  advice: string;
  time: number;
}

export interface Suitability {
  score: number;
  verdict: "good" | "prepare" | "avoid";
  start: number;
  end: number;
  factors: { id: FactorId; score: number }[];
  hazards: Hazard[];
}

const WEIGHTS: Record<FactorId, number> = {
  temperature: 0.28,
  wind: 0.22,
  precipitation: 0.3,
  visibility: 0.12,
  cloud_cover: 0.08,
};
const SEVERE_CAP = 25;
const CAUTION_CAP = 70;
const GOOD_SCORE = 65;
/** Gusts are brief, so they count for less than steady wind of the same speed. */
const GUST_EQUIVALENCE = 0.65;

type Curve = readonly (readonly [number, number])[];

const felt = (hour: Hour) => hour.feelsLike ?? hour.temperature;

const FACTORS: { id: FactorId; read: (hour: Hour) => number | null; curve: Curve }[] = [
  {
    id: "temperature",
    read: felt,
    curve: [
      [-20, 0],
      [-5, 35],
      [5, 75],
      [10, 100],
      [21, 100],
      [28, 65],
      [35, 15],
      [40, 0],
    ],
  },
  {
    id: "wind",
    read: ({ wind, gust }) =>
      wind === null ? null : Math.max(wind, (gust ?? 0) * GUST_EQUIVALENCE),
    curve: [
      [10, 100],
      [25, 75],
      [40, 40],
      [60, 5],
      [75, 0],
    ],
  },
  {
    id: "precipitation",
    // Raised when rain is likely but the predicted amount is small.
    read: ({ rain, rainChance }) =>
      rain === null ? null : Math.max(rain, (0.5 * (rainChance ?? 0)) / 100),
    curve: [
      [0, 100],
      [0.3, 75],
      [1, 50],
      [3, 20],
      [7, 0],
    ],
  },
  {
    id: "visibility",
    read: (hour) => hour.visibility,
    curve: [
      [200, 0],
      [1000, 20],
      [5000, 70],
      [10_000, 95],
      [16_000, 100],
    ],
  },
  {
    id: "cloud_cover",
    read: (hour) => hour.cloud,
    curve: [
      [20, 100],
      [60, 85],
      [100, 60],
    ],
  },
];

const atLeast = (value: number | null, limit: number) => value !== null && value >= limit;
const atMost = (value: number | null, limit: number) => value !== null && value <= limit;

interface HazardRule {
  code: string;
  severity: Severity;
  title: string;
  advice: string;
  applies: (hour: Hour) => boolean;
}

const HAZARDS: HazardRule[] = [
  {
    code: "thunderstorm",
    severity: "severe",
    title: "Thunderstorms",
    advice: "Stay off summits, ridges and open ground.",
    applies: ({ code }) => [95, 96, 99].includes(code ?? -1),
  },
  {
    code: "freezing_rain",
    severity: "severe",
    title: "Freezing rain",
    advice: "Rock and trail can ice over within minutes.",
    applies: ({ code }) => [56, 57, 66, 67].includes(code ?? -1),
  },
  {
    code: "damaging_gusts",
    severity: "severe",
    title: "Gusts of 75 km/h or more",
    advice: "Strong enough to knock you over on exposed ground, and to bring down branches.",
    applies: ({ gust }) => atLeast(gust, 75),
  },
  {
    code: "extreme_cold",
    severity: "severe",
    title: "Wind chill of -20 °C or colder",
    advice: "Exposed skin can freeze in under half an hour.",
    applies: (hour) => atMost(felt(hour), -20),
  },
  {
    code: "extreme_heat",
    severity: "severe",
    title: "Heat that feels like 38 °C or more",
    advice: "Heat exhaustion is likely on climbs. Go at dawn or on another day.",
    applies: (hour) => atLeast(felt(hour), 38),
  },
  {
    code: "heavy_precipitation",
    severity: "severe",
    title: "Heavy rain or snow",
    advice: "Expect fast water at stream crossings and poor footing.",
    applies: ({ rain }) => atLeast(rain, 7),
  },
  {
    code: "strong_gusts",
    severity: "caution",
    title: "Gusts above 50 km/h",
    advice: "Expect a struggle on ridges and passes.",
    applies: ({ gust }) => atLeast(gust, 50) && !atLeast(gust, 75),
  },
  {
    code: "low_visibility",
    severity: "caution",
    title: "Visibility under 1 km",
    advice: "Carry the route offline. The GPX file helps here.",
    applies: ({ visibility }) => atMost(visibility, 1000),
  },
  {
    code: "snowfall",
    severity: "caution",
    title: "Fresh snow",
    advice: "It can hide the trail and markers. Bring traction and gaiters.",
    applies: ({ snow }) => atLeast(snow, 1),
  },
  {
    code: "very_cold",
    severity: "caution",
    title: "Wind chill of -10 °C or colder",
    advice: "Cover your face and hands, and keep water from freezing.",
    applies: (hour) => atMost(felt(hour), -10) && !atMost(felt(hour), -20),
  },
  {
    code: "very_high_uv",
    severity: "caution",
    title: "Very high UV",
    advice: "Bring sunscreen, sunglasses and a hat.",
    applies: ({ uv }) => atLeast(uv, 8),
  },
];

/** The milder form of a hazard says nothing new once the serious one is listed. */
const COVERED_BY: Record<string, string> = {
  very_cold: "extreme_cold",
  strong_gusts: "damaging_gusts",
  snowfall: "heavy_precipitation",
};
export const mainHazards = (hazards: Suitability["hazards"]) =>
  hazards.filter(({ code }) => !hazards.some((other) => other.code === COVERED_BY[code]));

/** Worth packing for, but not a reason to rate the day lower. */
const ADVISORY_ONLY = new Set(["very_high_uv"]);

export function assess(hours: Hour[]): Suitability | null {
  const factors = FACTORS.flatMap(({ id, read, curve }) => {
    const scores = hours.flatMap((hour) => {
      const value = read(hour);
      return value === null ? [] : [interpolate(value, curve)];
    });
    if (scores.length === 0) return [];
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    return [{ id, score: 0.5 * average + 0.5 * Math.min(...scores) }];
  });
  if (factors.length === 0) return null;

  // Factors without data are left out, and the others share their weight.
  const totalWeight = factors.reduce((sum, { id }) => sum + WEIGHTS[id], 0);
  const raw = factors.reduce((sum, { id, score }) => sum + score * WEIGHTS[id], 0) / totalWeight;

  const hazards = HAZARDS.flatMap(({ applies, ...hazard }) => {
    const first = hours.find(applies);
    return first ? [{ ...hazard, time: first.time }] : [];
  });
  const limiting = hazards.filter(({ code }) => !ADVISORY_ONLY.has(code));
  const isSevere = limiting.some(({ severity }) => severity === "severe");
  const cap = isSevere ? SEVERE_CAP : limiting.length > 0 ? CAUTION_CAP : 100;
  const score = Math.round(Math.min(raw, cap));
  return {
    score,
    verdict: isSevere || score < 40 ? "avoid" : score >= GOOD_SCORE ? "good" : "prepare",
    start: hours[0].time,
    end: hours[hours.length - 1].time + HOUR_MS,
    factors,
    hazards,
  };
}

/** The best run of `duration` hours between two times, or null if none fits. Ties go early. */
export function bestWindow(
  hours: Hour[],
  duration: number,
  earliest: number,
  latestFinish: number,
): Suitability | null {
  const usable = hours.filter(({ time }) => time >= earliest && time + HOUR_MS <= latestFinish);
  let best: Suitability | null = null;
  for (let i = 0; i + duration <= usable.length; i++) {
    const result = assess(usable.slice(i, i + duration));
    if (result && (!best || result.score > best.score)) best = result;
  }
  return best;
}
