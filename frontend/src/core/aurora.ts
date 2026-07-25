/**
 * Aurora viewing potential: activity x clear sky x darkness x moonlight.
 *
 * Mirrors backend/app/algorithms/aurora.py and is tested against contracts/aurora.json. The
 * factors multiply because any one of them can hide the aurora on its own. The result ranks
 * conditions. It is not a probability.
 */

import type { Coordinates } from "./geo.ts";
import { interpolate } from "./scoring.ts";
import { HOUR_MS } from "./weather.ts";

export interface KpReading {
  time: number;
  kp: number;
  predicted: boolean;
}

/** NOAA's OVATION grid: one row per degree of latitude from -90, one column per longitude. */
export interface Ovation {
  observedAt: number;
  validAt: number;
  values: number[][];
}

export interface AuroraHour {
  time: number;
  index: number;
  activity: number;
  basis: "ovation" | "kp";
  cloud: number | null;
  sun: number;
  kp: number | null;
}

/** Centred dipole north pole, IGRF-14 for 2025. */
export const GEOMAGNETIC_POLE = { latitude: 80.8, longitude: -72.8 };
export const OVATION_REACH_MS = 1.5 * HOUR_MS;
const KP_PERIOD_MS = 3 * HOUR_MS;
const OVATION_SEARCH_DEGREES = 6;

const OVAL_EDGE_AT_KP0 = 66.5;
const OVAL_DEGREES_PER_KP = 2;
const HORIZON_REACH_DEGREES = 5;

export const CURVES = {
  ovation: [
    [0, 0],
    [5, 0.15],
    [15, 0.4],
    [30, 0.65],
    [50, 0.85],
    [80, 1],
  ],
  margin: [
    [-5, 0],
    [-2, 0.15],
    [0, 0.45],
    [3, 0.75],
    [7, 1],
  ],
  brightness: [
    [0, 0.25],
    [2, 0.5],
    [4, 0.85],
    [6, 1],
  ],
  cloud: [
    [10, 1],
    [30, 0.8],
    [60, 0.4],
    [85, 0.12],
    [100, 0.03],
  ],
  darkness: [
    [-18, 1],
    [-12, 0.85],
    [-9, 0.45],
    [-6, 0.1],
    [-3, 0],
  ],
} as const;

const MAX_MOONLIGHT_PENALTY = 0.2;
const RADIANS = Math.PI / 180;

export function geomagneticLatitude({ latitude, longitude }: Coordinates): number {
  const [phi, pole] = [latitude * RADIANS, GEOMAGNETIC_POLE.latitude * RADIANS];
  const dLon = (longitude - GEOMAGNETIC_POLE.longitude) * RADIANS;
  const sine = Math.sin(phi) * Math.sin(pole) + Math.cos(phi) * Math.cos(pole) * Math.cos(dLon);
  return Math.asin(Math.min(Math.max(sine, -1), 1)) / RADIANS;
}

/** Kp at which aurora may show low on the horizon. Above 9 means practically never. */
export function kpNeeded(geomagnetic: number): number {
  const reach = OVAL_EDGE_AT_KP0 - HORIZON_REACH_DEGREES;
  return Math.max(0, (reach - Math.abs(geomagnetic)) / OVAL_DEGREES_PER_KP);
}

export function activityFromKp(kp: number, geomagnetic: number): number {
  const edge = OVAL_EDGE_AT_KP0 - OVAL_DEGREES_PER_KP * kp;
  const margin = interpolate(Math.abs(geomagnetic) - edge, CURVES.margin);
  return margin * interpolate(kp, CURVES.brightness);
}

export function activityFromOvation(grid: Ovation, { latitude, longitude }: Coordinates): number {
  const poleward = latitude >= 0 ? 1 : -1;
  let best = 0;
  for (let step = 0; step <= OVATION_SEARCH_DEGREES; step++) {
    const row = Math.round(latitude + poleward * step) + 90;
    if (row < 0 || row > 180) break;
    const value = grid.values[row][((Math.round(longitude) % 360) + 360) % 360];
    const attenuation = 1 - step / (OVATION_SEARCH_DEGREES + 2);
    best = Math.max(best, interpolate(value, CURVES.ovation) * attenuation);
  }
  return best;
}

export function kpAt(series: KpReading[], time: number): number | null {
  return series.find((r) => r.time <= time && time < r.time + KP_PERIOD_MS)?.kp ?? null;
}

export interface SkyHour {
  time: number;
  sun: number;
  moon: number;
  moonLit: number;
  cloud: number | null;
}

export function scoreHour(
  at: Coordinates,
  sky: SkyHour,
  series: KpReading[],
  ovation: Ovation | null,
): AuroraHour | null {
  const kp = kpAt(series, sky.time);
  const useOvation = ovation && Math.abs(sky.time - ovation.validAt) <= OVATION_REACH_MS;
  if (!useOvation && kp === null) return null;
  const activity = useOvation
    ? activityFromOvation(ovation, at)
    : activityFromKp(kp!, geomagneticLatitude(at));
  // Unknown cloud counts as an average sky, never as a clear one.
  const clarity = sky.cloud === null ? 0.5 : interpolate(sky.cloud, CURVES.cloud);
  const darkness = interpolate(sky.sun, CURVES.darkness);
  const moonUp = Math.max(0, Math.sin(sky.moon * RADIANS));
  const moonlight = 1 - MAX_MOONLIGHT_PENALTY * sky.moonLit * moonUp;
  return {
    time: sky.time,
    index: Math.round(100 * activity * clarity * darkness * moonlight),
    activity,
    basis: useOvation ? "ovation" : "kp",
    cloud: sky.cloud,
    sun: sky.sun,
    kp,
  };
}

export function auroraLevel(index: number): string {
  if (index >= 60) return "High";
  if (index >= 35) return "Good";
  if (index >= 15) return "Moderate";
  return index >= 5 ? "Low" : "Very low";
}
