/** How dark and clear a night gets, from town lights, the Moon, twilight and cloud. */

import type { Coordinates } from "./geo.ts";
import { interpolate } from "./scoring.ts";
import { elevationOf, moonLight, type Night } from "./sky.ts";
import { HOUR_MS, hourAt, type Hour } from "./weather.ts";

const RADIANS = Math.PI / 180;

/** Darkness of the sky overhead in magnitudes per square arcsecond. Higher is darker. */
const TWILIGHT = [
  [-18, 22.5],
  [-15, 21],
  [-12, 18.5],
  [-9, 15.5],
  [-6, 12.5],
  [0, 7.5],
  [10, 4],
] as const;
/** A sky lit by a full Moon at the zenith, away from the Moon itself. */
const FULL_MOON_SKY = 17.9;

const toLight = (brightness: number) => 10 ** (-0.4 * brightness);

/**
 * Sky brightness with twilight and moonlight added to what lamps cause.
 * The Moon's dimming with phase follows Krisciunas and Schaefer (1991).
 */
export function skyBrightness(
  lampsOnly: number,
  sun: number,
  moon: { altitude: number; lit: number },
): number {
  const phaseAngle = Math.acos(Math.min(Math.max(2 * moon.lit - 1, -1), 1)) / RADIANS;
  const dimming = 0.026 * phaseAngle + 4e-9 * phaseAngle ** 4;
  const moonLight =
    toLight(FULL_MOON_SKY + dimming) * Math.max(Math.sin(moon.altitude * RADIANS), 0);
  const twilight = sun < -18 ? 0 : toLight(interpolate(sun, TWILIGHT));
  return -2.5 * Math.log10(toLight(lampsOnly) + moonLight + twilight);
}

/** Faintest star visible to the naked eye. Below about 0 only the brightest planets are left. */
export const faintestStar = (brightness: number): number =>
  7.93 - 5 * Math.log10(10 ** (4.316 - brightness / 5) + 1);

/** Sky brightness at which each Bortle class gives way to the next. */
const BORTLE_EDGES = [21.99, 21.89, 21.69, 20.49, 19.5, 18.94, 18.38, 17.8];
export const bortleClass = (brightness: number): number =>
  1 + BORTLE_EDGES.filter((edge) => brightness < edge).length;

const BORTLE_STEPS = [
  [16.5, 9.5],
  ...BORTLE_EDGES.map((edge, index) => [edge, index + 1.5] as const).toReversed(),
  [22, 1],
] as const;
/** The class with everything in between, so that a map can change gradually. */
export const bortleScale = (brightness: number): number => interpolate(brightness, BORTLE_STEPS);

/** The nine classes after John Bortle, and what each looks like. */
export const SKIES: Record<number, { name: string; sight: string }> = {
  1: { name: "Excellent dark sky", sight: "The Milky Way is bright enough to cast faint shadows." },
  2: { name: "Truly dark sky", sight: "The Milky Way shows its fine structure." },
  3: { name: "Rural sky", sight: "The Milky Way is clear, with a glow low on the horizon." },
  4: { name: "Between country and suburb", sight: "The Milky Way is clear only high up." },
  5: { name: "Suburban sky", sight: "The Milky Way is faint, and only overhead." },
  6: { name: "Bright suburb", sight: "At best a hint of the Milky Way." },
  7: { name: "Edge of a city", sight: "The Milky Way is gone and the sky is grey." },
  8: { name: "City sky", sight: "Only the brighter constellations are left." },
  9: { name: "Inner city", sight: "The Moon, planets and a few bright stars." },
};

export interface NightHour {
  time: number;
  sun: number;
  moon: number;
  /** Share of the sky covered by cloud, or null when unknown. */
  cloud: number | null;
  /** Magnitude of the faintest star that shows. */
  faintest: number;
}

/** Every full hour of a night. `lamps` is the brightness of the sky from towns alone. */
export function nightHours(
  at: Coordinates,
  night: Night,
  lamps: number,
  forecast: Hour[],
): NightHour[] {
  const from = night.civilDusk ?? night.sunset ?? night.middle - 6 * HOUR_MS;
  const to = night.civilDawn ?? night.sunrise ?? night.middle + 6 * HOUR_MS;
  const { lit } = moonLight(night.middle);
  const hours: NightHour[] = [];
  for (let time = Math.ceil(from / HOUR_MS) * HOUR_MS; time <= to; time += HOUR_MS) {
    const [sun, moon] = [elevationOf("Sun", at, time), elevationOf("Moon", at, time)];
    const faintest = faintestStar(skyBrightness(lamps, sun, { altitude: moon, lit }));
    hours.push({ time, sun, moon, cloud: hourAt(forecast, time)?.cloud ?? null, faintest });
  }
  return hours;
}

const HALF_CLOUDY = 50;
const quality = ({ faintest, cloud }: NightHour) =>
  Math.min(Math.max((faintest - 2.5) / 4, 0), 1) * (1 - (cloud ?? HALF_CLOUDY) / 100);
export const bestNightHour = (hours: NightHour[]): NightHour =>
  hours.reduce((a, b) => (quality(b) > quality(a) ? b : a));
