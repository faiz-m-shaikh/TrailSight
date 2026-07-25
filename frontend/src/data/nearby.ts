/** Parking, beds and supplies around a trailhead. */

import { boundsAround, distance, toPosition, type Coordinates, type Position } from "@/core/geo";
import type { Park } from "@/core/parks";
import { SourceError } from "./http";
import { fetchElementsAround, queryPlaces, reachAround, type Element } from "./overpass";

export const NEARBY_GROUPS = ["parking", "stay", "supplies"] as const;
export type NearbyGroup = (typeof NEARBY_GROUPS)[number];

export interface NearbyPlace {
  id: string;
  group: NearbyGroup;
  /** What it is, in words. */
  kind: string;
  name: string;
  position: Position;
  /** Metres to the trailhead in a straight line. */
  away: number;
  /** Short facts, such as "40 spaces". */
  facts: string[];
  about: string;
  phone: string | null;
}

type Tags = Record<string, string>;
const KINDS: [key: string, value: string, group: NearbyGroup, kind: string][] = [
  ["amenity", "parking", "parking", "Parking"],
  ["tourism", "hotel", "stay", "Hotel"],
  ["tourism", "motel", "stay", "Motel"],
  ["tourism", "guest_house", "stay", "Guest house"],
  ["tourism", "hostel", "stay", "Hostel"],
  ["tourism", "chalet", "stay", "Cabin"],
  ["tourism", "alpine_hut", "stay", "Mountain hut"],
  ["tourism", "camp_site", "stay", "Campground"],
  ["tourism", "caravan_site", "stay", "RV park"],
  ["shop", "supermarket", "supplies", "Supermarket"],
  ["shop", "convenience", "supplies", "Small shop"],
  ["shop", "outdoor", "supplies", "Outdoor gear"],
  ["amenity", "fuel", "supplies", "Fuel"],
  ["amenity", "restaurant", "supplies", "Restaurant"],
  ["amenity", "cafe", "supplies", "Café"],
];
/** Food for the trail and fuel matter more than another place to eat. */
const EATING = new Set(["Restaurant", "Café"]);

export const PARKING_REACH_M = 2500;
/** Looked at in turn, until there is enough to choose from. */
const REACHES_M = [9_000, 45_000];
const ENOUGH = 8;
const MOST_FOUND = 900;
const SHOWN: Record<NearbyGroup, number> = { parking: 8, stay: 12, supplies: 10 };
const MOST_EATING = 4;
const [SAME_LOT_M, LOT_REACH_M] = [180, 12_000];
/** One hotel is often mapped as several buildings. */
const SAME_NAME_M = 800;
/** Pitches for hikers on the way, which nobody can drive to. */
const isBackcountry = (tags: Tags) =>
  tags.backcountry === "yes" || /^(camp ?)?site \w{1,3}$/i.test(tags.name ?? "");

export interface NearbyPlaces {
  places: NearbyPlace[];
  /** Metres around the trailhead that were looked at. */
  reach: number;
}

/** Places around a trailhead, closest first. */
export async function fetchNearby(
  at: Coordinates,
  park: Park | null,
  signal?: AbortSignal,
): Promise<NearbyPlaces> {
  const here = toPosition(at);
  const { found, reach } = await lookAround(at, signal);
  const lots = (park?.lots ?? [])
    .map((lot): NearbyPlace => ({
      id: `lot-${lot.name}`,
      group: "parking",
      kind: "Park service parking",
      name: lot.name,
      position: lot.position,
      away: distance(lot.position, here),
      facts: [
        ...(lot.spaces > 0 ? [`${lot.spaces} spaces`] : []),
        ...(lot.accessible > 0 ? [`${lot.accessible} accessible`] : []),
        ...lot.fees.filter(({ cost }) => Number(cost) > 0).map(({ cost }) => `$${Number(cost)}`),
      ],
      about: lot.about,
      phone: null,
    })) // prettier-ignore
    .filter(({ away }) => away < LOT_REACH_M);
  const others = found.filter(
    ({ group, position }) =>
      group !== "parking" || !lots.some((lot) => distance(lot.position, position) < SAME_LOT_M),
  );
  const nearest = [...lots, ...others]
    .sort((a, b) => a.away - b.away)
    .filter(
      (place, index, all) =>
        place.name === place.kind ||
        !all
          .slice(0, index)
          .some(
            ({ name, position }) =>
              name === place.name && distance(position, place.position) < SAME_NAME_M,
          ),
    );
  const places = NEARBY_GROUPS.flatMap((group) => {
    let eating = 0;
    return nearest
      .filter((place) => place.group === group)
      .filter(({ kind }) => !EATING.has(kind) || ++eating <= MOST_EATING)
      .slice(0, SHOWN[group]);
  });
  return { places, reach };
}

/** As far as it takes to find enough, or only close by when the server is busy. */
async function lookAround(
  at: Coordinates,
  signal?: AbortSignal,
): Promise<{ found: NearbyPlace[]; reach: number }> {
  const here = toPosition(at);
  const read = (elements: Element[]) => elements.flatMap((element) => toPlace(element, here) ?? []);
  let closest: { found: NearbyPlace[]; reach: number } | null = null;
  try {
    for (const reach of REACHES_M) {
      closest = { found: read(await search(at, reach, signal)), reach };
      if (closest.found.filter(({ group }) => group === "stay").length >= ENOUGH) break;
    }
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
  }
  if (closest) return closest;
  const reach = reachAround(at);
  const found = read(await fetchElementsAround(at)).filter(
    ({ group, kind, name, away }) =>
      away < reach && (group === "parking" ? away < PARKING_REACH_M : name !== kind),
  );
  return { found, reach };
}

function search(at: Coordinates, reach: number, signal?: AbortSignal): Promise<Element[]> {
  const box = (metres: number) => {
    const { south, west, north, east } = boundsAround(at, metres);
    return [south, west, north, east].map((value) => value.toFixed(3)).join();
  };
  const values = (key: string, group: NearbyGroup) =>
    KINDS.filter(([k, , g]) => k === key && g === group).map(([, value]) => value).join("|"); // prettier-ignore
  return queryPlaces(
    `;(
      nwr["amenity"="parking"]["access"!~"^(private|no|customers|permit)$"](${box(PARKING_REACH_M)});
      nwr["tourism"~"^(${values("tourism", "stay")})$"]["name"](${box(reach)});
      nwr["shop"~"^(${values("shop", "supplies")})$"]["name"](${box(reach)});
      nwr["amenity"~"^(${values("amenity", "supplies")})$"]["name"](${box(reach)});
    );
    out tags center ${MOST_FOUND};`,
    signal,
  );
}

export function toPlace(
  { type, id, tags, lat, lon, center }: Element,
  here: Position,
): NearbyPlace | null {
  const match = KINDS.find(([key, value]) => tags[key] === value);
  const at = center ?? (lat !== undefined && lon !== undefined ? { lat, lon } : null);
  if (!match || !at) return null;
  const [, , group, kind] = match;
  if (group === "stay" && isBackcountry(tags)) return null;
  const position: Position = [at.lon, at.lat];
  return {
    id: `${type[0]}${id}`, group, kind, name: tags.name ?? kind, position,
    away: distance(position, here), facts: factsOf(tags, group), about: "",
    phone: tags.phone ?? tags["contact:phone"] ?? null,
  }; // prettier-ignore
}

function factsOf(tags: Tags, group: NearbyGroup): string[] {
  const spaces = Number(tags.capacity);
  const stars = Number.parseInt(tags.stars ?? "", 10);
  const street = tags.parking === "street_side" || tags.parking === "lane";
  return [
    group === "parking" && spaces > 0 && `${spaces} spaces`,
    group === "parking" && street && "along the road",
    group === "parking" && (tags.fee === "yes" ? "paid" : tags.fee === "no" ? "free" : false),
    group === "stay" && stars > 0 && `${stars} ${stars === 1 ? "star" : "stars"}`,
    tags.seasonal === "yes" && "not all year",
  ].filter((fact) => typeof fact === "string");
}
