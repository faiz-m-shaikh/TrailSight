import { packingList, type PackingItem } from "@/core/packing";
import { nearestOnLine } from "@/core/geo";
import { waterNeeded } from "@/core/hike";
import { entryOf, isRequired } from "@/core/permits";
import type { OfficialHike, Park } from "@/core/parks";
import type { Permit } from "@/core/trail";
import { extent } from "@/core/weather";
import type { Units } from "@/state/settings";
import { FACILITY_NAMES } from "./facilityNames";
import * as f from "./format";
import type { Hike } from "./useHike";

const NEAR_DARK_MS = 90 * 60_000;
/** A walk this short needs little, whatever the day is like. */
const USUAL_HOURS = 4;
const WATER_REACH_M = 200;

interface PackingFor {
  hike: Hike;
  day: number;
  park: Park | null;
  official: OfficialHike | null;
  permits: Permit[];
  /** Deepest snow known on the way, in centimetres. */
  snow: number;
  avalancheDanger: number | null;
  units: Units;
  isBeginnerGroup: boolean;
  withDog: boolean;
}

/** The packing list for one trail on one day. */
export function packFor(trip: PackingFor): PackingItem[] {
  const { hike, park, official, permits, units } = trip;
  const { trail, route, facilities, climb } = hike;
  const day = hike.forecast!.days[trip.day];
  const plan = hike.plans?.[trip.day] ?? null;
  const hours = plan?.hours ?? trail.known?.hours ?? USUAL_HOURS;
  const felt = extent((plan?.stops ?? []).map(({ hour }) => hour?.feelsLike ?? null));
  const [low, high] = felt ?? [day.low, day.high];
  const water = facilities
    .filter(({ kind, drinkable }) => (kind === "water" || kind === "spring") && drinkable !== false)
    .map(({ kind, name, position, drinkable }) => ({
      ...nearestOnLine(position, route),
      name: name ?? FACILITY_NAMES[kind],
      isTreated: kind === "water" || drinkable === true,
    }))
    .filter(({ distance }) => distance < WATER_REACH_M)
    .sort((a, b) => a.along - b.along);
  const required = permits.find(isRequired);
  const mapped =
    trail.facts.dogs === "no" || trail.facts.dogs === "leashed" ? trail.facts.dogs : null;
  return packingList({
    hours,
    low,
    high,
    rainChance: day.rainChance,
    hazards: plan?.suitability?.hazards ?? [],
    climb: climb?.gain ?? 0,
    maxElevation: climb?.max ?? 0,
    litres: waterNeeded(hours, high),
    finishesNearDark: Boolean(plan && day.sunset && day.sunset - plan.finish < NEAR_DARK_MS),
    isBeginnerGroup: trip.isBeginnerGroup,
    withDog: trip.withDog,
    water,
    isMapped: hike.details.isSuccess,
    fords: facilities.filter(({ kind }) => kind === "ford").length,
    hasToilet: facilities.some(({ kind }) => kind === "toilets"),
    snow: trip.snow,
    avalancheDanger: trip.avalancheDanger,
    permit: required ? `${required.title.toLowerCase()}, says ${required.from}` : null,
    entry: park && entryOf(park),
    park: park?.code ?? null,
    isSteepScramble: trail.facts.difficulty === "hard" || trail.facts.difficulty === "expert",
    dogs: official?.pets ?? mapped,
    gear: trail.known?.gear ?? [],
    say: {
      temperature: (celsius) => f.temperature(celsius, units),
      height: (meters) => f.height(meters, units),
      length: (meters) => f.length(meters, units),
      depth: (centimetres) => f.depth(centimetres, units),
      water: (litres) => f.litres(litres, units),
    },
  });
}
