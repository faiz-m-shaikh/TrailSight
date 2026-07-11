/** The six steps of the US air quality index, from 1 good to 6 hazardous. */

const LIMITS = [50, 100, 150, 200, 300];

export const airCategory = (aqi: number): number =>
  LIMITS.filter((limit) => aqi > limit).length + 1;

export const AIR_NAMES = [
  "",
  "Clean air",
  "Moderate air quality",
  "Air unhealthy for sensitive people",
  "Unhealthy air",
  "Very unhealthy air",
  "Hazardous air",
];
