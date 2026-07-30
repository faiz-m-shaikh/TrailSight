import { Body, Equator, Horizon, MakeTime, Observer, SiderealTime } from "astronomy-engine";

import { wrapLongitude, type Coordinates } from "@/core/geo";

/** The point on Earth directly below the Sun. */
export function subsolarPoint(time: number): Coordinates {
  const moment = MakeTime(new Date(time));
  const { ra, dec } = Equator(Body.Sun, moment, new Observer(0, 0, 0), true, true);
  return { latitude: dec, longitude: wrapLongitude((ra - SiderealTime(moment)) * 15) };
}

/** Where the Sun stands in the sky, in radians: above the horizon, and clockwise from north. */
export function sunDirection(
  { latitude, longitude }: Coordinates,
  time: number,
): { altitude: number; azimuth: number } {
  const moment = MakeTime(new Date(time));
  const observer = new Observer(latitude, longitude, 0);
  const { ra, dec } = Equator(Body.Sun, moment, observer, true, true);
  const { altitude, azimuth } = Horizon(moment, observer, ra, dec, "normal");
  return { altitude: (altitude * Math.PI) / 180, azimuth: (azimuth * Math.PI) / 180 };
}
