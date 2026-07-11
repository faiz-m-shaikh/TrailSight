/** Sun, Moon and darkness, computed on the device. */

import {
  Body,
  Equator,
  Horizon,
  Illumination,
  MakeTime,
  MoonPhase,
  Observer,
  SearchAltitude,
  SearchHourAngle,
  SearchRiseSet,
  type AstroTime,
} from "astronomy-engine";

import type { Coordinates } from "./geo.ts";

/** One night, from solar noon to solar noon. Null when an event does not happen. */
export interface Night {
  sunset: number | null;
  civilDusk: number | null;
  dark: number | null;
  darkEnds: number | null;
  civilDawn: number | null;
  sunrise: number | null;
  middle: number;
}

const observerAt = ({ latitude, longitude }: Coordinates) => new Observer(latitude, longitude, 0);

export function elevationOf(body: "Sun" | "Moon", at: Coordinates, time: number): number {
  const [moment, observer] = [MakeTime(new Date(time)), observerAt(at)];
  const { ra, dec } = Equator(Body[body], moment, observer, true, true);
  return Horizon(moment, observer, ra, dec, "normal").altitude;
}

export function moonLight(time: number): { lit: number; phase: string } {
  const names = ["New Moon", "Waxing crescent", "First quarter", "Waxing gibbous",
    "Full Moon", "Waning gibbous", "Last quarter", "Waning crescent"]; // prettier-ignore
  const moment = new Date(time);
  return {
    lit: Illumination(Body.Moon, moment).phase_fraction,
    phase: names[Math.round(MoonPhase(moment) / 45) % 8],
  };
}

/** The current night, or the coming one during the day. */
export function nightAt(at: Coordinates, time: number): Night {
  const observer = observerAt(at);
  const nextNoon = SearchHourAngle(Body.Sun, observer, 0, new Date(time)).time;
  const previousNoon = SearchHourAngle(Body.Sun, observer, 0, nextNoon.AddDays(-1.1)).time;
  const previousMiddle = SearchHourAngle(Body.Sun, observer, 12, previousNoon).time;
  const isMorning = previousMiddle.date.getTime() < time && elevationOf("Sun", at, time) > 0;
  const noon = isMorning ? nextNoon : previousNoon;
  const middle = SearchHourAngle(Body.Sun, observer, 12, noon).time;

  const crossing = (direction: 1 | -1, altitude: number, from: AstroTime) =>
    SearchAltitude(Body.Sun, observer, direction, from, 0.52, altitude)?.date.getTime() ?? null;
  const horizon = (direction: 1 | -1, from: AstroTime) =>
    SearchRiseSet(Body.Sun, observer, direction, from, 0.52)?.date.getTime() ?? null;
  return {
    sunset: horizon(-1, noon),
    civilDusk: crossing(-1, -6, noon),
    dark: crossing(-1, -18, noon),
    middle: middle.date.getTime(),
    darkEnds: crossing(1, -18, middle),
    civilDawn: crossing(1, -6, middle),
    sunrise: horizon(1, middle),
  };
}
