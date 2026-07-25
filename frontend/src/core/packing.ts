/** What to bring: first what this trail calls for, then this day, then what always belongs along. */

import type { Entry } from "./permits.ts";
import type { Suitability } from "./suitability.ts";

export interface PackingInput {
  hours: number;
  low: number | null;
  high: number | null;
  rainChance: number | null;
  hazards: Suitability["hazards"];
  climb: number;
  maxElevation: number;
  litres: number;
  finishesNearDark: boolean;
  isBeginnerGroup: boolean;
  withDog: boolean;
  /** Drinking water and springs on the way, as metres from the start. */
  water: { name: string; along: number; isTreated: boolean }[];
  fords: number;
  /** Whether the map data has been read, so that what is missing from it says something. */
  isMapped: boolean;
  hasToilet: boolean;
  /** Centimetres of snow on the ground, as far as known. */
  snow: number;
  avalancheDanger: number | null;
  /** Whether something has to be booked before setting off. */
  permit: string | null;
  entry: Entry | null;
  /** Four-letter code of the national park. */
  park: string | null;
  isSteepScramble: boolean;
  dogs: "yes" | "no" | "leashed" | null;
  /** Things that only this hike is known to need. */
  gear: [item: string, why: string][];
  /** Writes values in the units someone uses. */
  say: {
    temperature: (celsius: number) => string;
    height: (meters: number) => string;
    length: (meters: number) => string;
    depth: (centimetres: number) => string;
    water: (litres: number) => string;
  };
}

export type PackingGroup = "trail" | "day" | "always";
export interface PackingItem {
  group: PackingGroup;
  item: string;
  why: string;
}

/** Parks that ask hikers to carry bear spray, and parks that do not allow it. */
const BEAR_SPRAY = new Set(["yell", "grte", "glac"]);
const NO_BEAR_SPRAY = new Set(["yose", "seki"]);
/** Longer walks than this are spread over several days. */
const LONGEST_DAY_HOURS = 14;
const [DANGEROUS_SNOW, DEEP_SNOW_CM, SNOW_CM] = [3, 40, 5];

type Item = [item: string, why: string] | false;

export function packingList(input: PackingInput): PackingItem[] {
  const group = (name: PackingGroup, items: Item[]) =>
    items.flatMap((entry) => (entry ? [{ group: name, item: entry[0], why: entry[1] }] : []));
  return [
    ...group("trail", forTrail(input)),
    ...group("day", forDay(input)),
    ...group("always", always(input)),
  ];
}

function forTrail(input: PackingInput): Item[] {
  const { hours, climb, maxElevation, water, fords, entry, park, say } = input;
  const isOvernight = hours > LONGEST_DAY_HOURS;
  const refill = water.find(({ along }) => along > 0);
  return [
    input.permit !== null && ["Your permit or booking, saved offline", input.permit],
    entry !== null && [
      entry.takesNationalPass
        ? `Park entry, $${Math.round(entry.cost)} a ${entry.per}, or your annual pass`
        : `Park entry, $${Math.round(entry.cost)} a ${entry.per}`,
      "the entrance fee of this park",
    ],
    ...input.gear,
    fords > 0 && [
      "Sandals or spare socks for wading",
      fords === 1 ? "one stream crossing without a bridge" : `${fords} stream crossings without a bridge`, // prettier-ignore
    ],
    refill !== undefined && hours > 2.5 && [
      refill.isTreated ? "A bottle to refill on the way" : "Water filter or tablets",
      `${refill.name}, ${say.length(refill.along)} from the start`,
    ],
    input.isMapped && water.length === 0 && hours > 2.5 && [
      "All the water you need",
      "no drinking water or spring is mapped along the way",
    ],
    input.isMapped && !input.hasToilet && hours > 2 && [
      "Toilet paper, a small trowel and a bag to carry it out",
      "no toilet is mapped on this trail",
    ],
    input.isSteepScramble && [
      "Light gloves and shoes with a sticky sole",
      "the path is graded as steep and exposed, and you may need your hands",
    ],
    climb > 600 && ["Trekking poles", `${say.height(climb)} up, and the same again for your knees going down`],
    maxElevation > 2700 && [
      "Sunglasses with full protection and lip balm",
      `the sun burns faster at ${say.height(maxElevation)}`,
    ],
    park !== null && BEAR_SPRAY.has(park) && [
      "Bear spray, within reach",
      "grizzly country, and the park asks hikers to carry it",
    ],
    park !== null && NO_BEAR_SPRAY.has(park) && [
      "A box or bag that keeps food from bears",
      "black bears live here. Leave bear spray at home, as this park does not allow it",
    ],
    isOvernight && ["Tent, sleeping bag, stove and food for the nights", `about ${Math.round(hours)} hours of walking is more than a day`],
    input.withDog && input.dogs === "no" && ["Leave the dog at home", "dogs are not allowed on this trail"],
    input.withDog && input.dogs !== "no" && [
      "Leash, bowl and water for your dog",
      input.dogs === "leashed" ? "dogs have to be on a leash here" : "dogs overheat before people do",
    ],
  ]; // prettier-ignore
}

function forDay(input: PackingInput): Item[] {
  const { hours, low, high, rainChance, hazards, maxElevation, litres, snow, say } = input;
  const has = (code: string) => hazards.some((hazard) => hazard.code === code);
  const isDangerous = (input.avalancheDanger ?? 0) >= DANGEROUS_SNOW;
  return [
    [
      `${say.water(litres)} of water each`,
      high !== null && high > 24
        ? `${hours.toFixed(1)} hours in up to ${say.temperature(high)}`
        : `for about ${hours.toFixed(1)} hours`,
    ],
    snow >= DEEP_SNOW_CM && ["Snowshoes", `up to ${say.depth(snow)} of snow on the ground`],
    ((snow >= SNOW_CM && snow < DEEP_SNOW_CM) || has("snowfall")) && [
      "Spikes to pull over your shoes",
      snow >= SNOW_CM ? `about ${say.depth(snow)} of snow on the ground` : "snow is forecast",
    ],
    snow >= SNOW_CM && isDangerous && [
      "Avalanche transceiver, shovel and probe, and the skill to use them",
      `avalanche danger is ${input.avalancheDanger} of 5`,
    ],
    low !== null && low < 12 && ["Warm layer", `down to ${say.temperature(low)} on the way`],
    low !== null && low < 3 && ["Gloves and a hat", "near or below freezing"],
    maxElevation > 2400 && low !== null && low >= 3 && [
      "Extra layer for the top",
      `${say.height(maxElevation)} is colder and windier`,
    ],
    rainChance !== null && rainChance > 25 && ["Rain jacket", `${Math.round(rainChance)}% chance of rain`],
    (has("strong_gusts") || has("damaging_gusts")) && ["Windproof shell", "strong gusts are forecast"],
    (has("very_high_uv") || (high !== null && high > 22)) && ["Sunscreen and a sun hat", "strong sun"],
    high !== null && high > 29 && ["Salty snacks or electrolytes", `up to ${say.temperature(high)}`],
    input.finishesNearDark && ["Headlamp", "you finish close to dark"],
  ]; // prettier-ignore
}

function always({ hours, isBeginnerGroup, finishesNearDark }: PackingInput): Item[] {
  return [
    [
      hours > 6 ? "Phone with this map saved, and a power bank" : "Phone with this map saved",
      "signal is often missing on trails",
    ],
    hours > 4
      ? ["Lunch and snacks", `${Math.ceil(hours / 2)} breaks on a day this long`]
      : ["Snacks", "keeps energy steady"],
    ["Small first aid kit", "blisters and scrapes"],
    hours > 4 && !finishesNearDark && ["Small light", "in case it takes longer than planned"],
    isBeginnerGroup && ["More snacks and time than you think", "children set the pace"],
  ];
}
