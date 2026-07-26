/**
 * Place search. Our own index answers instantly and forgives typos. Wikipedia and OpenStreetMap
 * then fill in what it lacks, and all three are ranked together by match and fame.
 */

import { z } from "zod";

import { distance, toPosition, type Coordinates } from "@/core/geo";
import type { PlaceKind } from "@/core/place";
import { SearchIndex, nearness, prepare, queryWords, rank, relevance, words } from "@/core/search";
import { hikesAsPlaces } from "./hikes";
import { getJson } from "./http";
import { loadPlaces, type Match } from "./places";
import { searchArticles, type Article } from "./wiki";

export type { Match } from "./places";

const LIMIT = 8;
const DAY_MS = 86_400_000;
const PHOTON_URL = "https://photon.komoot.io/api/";
const SAME_PLACE_M = 12_000;

const SAME_TRAIL_M = 9_000;
/** The index also lists the best-known hikes, but only as a point somewhere on them. */
const isSameTrail = (hike: Match, place: Match) =>
  (place.kind === "trail" || place.kind === "landmark") &&
  Math.abs(place.latitude - hike.latitude) < 0.1 &&
  words(place.name).join() === words(hike.name).join() &&
  distance(toPosition(hike), toPosition(place)) < SAME_TRAIL_M;

/** A hike found under two of its names is still one result. */
export const withoutRepeats = (matches: Match[]) =>
  matches.filter(
    ({ trailId }, i) => !trailId || matches.findIndex((other) => other.trailId === trailId) === i,
  );

let index: Promise<SearchIndex<Match>> | null = null;

export function loadIndex(): Promise<SearchIndex<Match>> {
  index ??= Promise.all([hikesAsPlaces(), loadPlaces()])
    .then(([hikes, places]) => {
      const others = places.filter((place) => !hikes.some((hike) => isSameTrail(hike, place)));
      return SearchIndex.build([...hikes, ...others]);
    })
    .catch((error: unknown) => {
      index = null;
      throw error;
    });
  return index;
}

/** Favours what lies around `near`, the part of the map someone is looking at. */
const weighBy = (near: Coordinates | null) => (place: Coordinates) =>
  near ? nearness(distance(toPosition(near), toPosition(place)) / 1000) : 1;

export async function searchLocal(text: string, near: Coordinates | null = null): Promise<Match[]> {
  const index = await loadIndex();
  const search = (name: string, weigh: (place: Match) => number) =>
    index.search(name, LIMIT * 2, weigh).map(({ item, score }) => ({ ...item, score }));
  const found = search(text, weighBy(near));
  return withHikes(withoutRepeats(found.length > 0 ? found : await searchWithin(text, search)));
}

const WITHIN_KM = 90;

/** "Watchman Trail Zion" names a trail and the area it is in, in either order. */
async function searchWithin(
  text: string,
  search: (text: string, weigh: (place: Match) => number) => Match[],
): Promise<Match[]> {
  const [byName, said] = [await loadNames(), words(text)];
  let best: { fame: number; found: Match[] } = { fame: 0, found: [] };
  for (let split = 1; split < said.length; split++) {
    const [head, tail] = [said.slice(0, split).join(" "), said.slice(split).join(" ")];
    for (const [name, areaName] of [
      [head, tail],
      [tail, head],
    ]) {
      const area = byName.get(areaName);
      if (!area || area.fame <= best.fame) continue;
      const gap = (place: Match) => distance(toPosition(area), toPosition(place)) / 1000;
      const found = search(name, (place) => (gap(place) < WITHIN_KM ? 1 : 0)).filter(({ score }) => score > 0); // prettier-ignore
      if (found.length > 0) best = { fame: area.fame, found };
    }
  }
  return best.found;
}

/** Kept as they are: their area was matched by place rather than by a word in the text. */
const isExactArea = (text: string, matches: Match[]) =>
  matches.length > 0 && matches.every((match) => relevance(queryWords(text), prepare(match)) === 0);

export async function searchPlaces(
  text: string,
  signal?: AbortSignal,
  near: Coordinates | null = null,
): Promise<Match[]> {
  const sources = await Promise.allSettled([
    searchLocal(text, near),
    searchArticles(text, signal).then((articles) => articles.flatMap(fromArticle)),
    searchPhoton(text, near, signal),
  ]);
  if (signal?.aborted) return [];
  const answered = sources.filter((source) => source.status === "fulfilled");
  if (answered.length === 0) throw (sources[0] as PromiseRejectedResult).reason;
  const [local] = sources;
  if (local.status === "fulfilled" && isExactArea(text, local.value)) {
    return local.value.slice(0, LIMIT);
  }
  const found = answered.flatMap((source) => source.value);
  return withHikes(mergeMatches(text, found, near));
}

/** People come here for the outdoors, so a town only wins when nothing else has the name. */
const KIND_WEIGHT: Partial<Record<PlaceKind, number>> = { town: 0.5, landmark: 0.85 };
const HIKES_AROUND = 2;
const AROUND_M = 25_000;

/** Puts the best-known hikes of a place right below it. */
async function withHikes(matches: Match[]): Promise<Match[]> {
  const [first, ...rest] = matches;
  if (!first || first.trailId || first.kind === "trail") return matches;
  const listed = new Set(matches.map(({ trailId }) => trailId));
  const hikes = withoutRepeats(await hikesAsPlaces())
    .filter((hike) => !listed.has(hike.trailId))
    .filter((hike) => distance(toPosition(hike), toPosition(first)) < AROUND_M)
    .slice(0, HIKES_AROUND);
  return [first, ...hikes, ...rest].slice(0, LIMIT);
}

/** Score everything the same way, then keep the best record of each place. */
export function mergeMatches(
  text: string,
  matches: Match[],
  near: Coordinates | null = null,
): Match[] {
  const weigh = weighBy(near);
  const query = queryWords(text);
  const scored = matches
    .map((match) => ({
      ...match,
      score:
        rank(relevance(query, prepare(match)), match.fame) *
        (KIND_WEIGHT[match.kind] ?? 1) *
        weigh(match),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const kept: Match[] = [];
  for (const match of scored) {
    const same = kept.find(
      (other) =>
        words(other.name).join() === words(match.name).join() &&
        distance(toPosition(other), toPosition(match)) < SAME_PLACE_M,
    );
    if (!same) kept.push(match);
    else {
      same.picture ??= match.picture;
      same.image ??= match.image;
      same.note ||= match.note;
      same.region ||= match.region;
    }
  }
  return withoutRepeats(kept).slice(0, LIMIT);
}

const KIND_WORDS: [RegExp, PlaceKind][] = [
  [/\b(trails?|footpaths?|hik(e|ing)|walking route|path)\b/i, "trail"],
  [/\b(parks?|national monument|reserve|wilderness|forests?|refuge)\b/i, "park"],
  [/\b(waterfalls?|falls)\b/i, "waterfall"],
  [/\b(canyons?|gorges?|valleys?)\b/i, "canyon"],
  [/\b(range|mountains|massif)\b/i, "range"],
  [/\b(mountain|peak|summit|volcano|stratovolcano|butte|mesa|ridge)\b/i, "mountain"],
  [/\b(lakes?|reservoir)\b/i, "lake"],
  [/\b(city|town|village|community|municipality|borough)\b/i, "town"],
];

/** What an article without a kind has to be about to be worth a visit. */
const WORTH_A_VISIT =
  /\b(rock|formation|islands?|beach|coast|camp|pass|glacier|caves?|springs?|arch|cliffs?|natural|nature|scenic|viewpoint|desert|fjord|bay|archaeological|ruins|monastery|volcanic|geological|dunes?|hiking|region)\b/i;

function fromArticle(article: Article): Match | [] {
  const { title, description, views, image, latitude, longitude } = article;
  const [, name, detail = ""] = /^(.*?)(?: \((.+)\)|, (?:[A-Z].+))?$/.exec(title) ?? [];
  const kind = KIND_WORDS.find(([pattern]) => pattern.test(`${description} ${title}`))?.[1];
  if (!kind && !WORTH_A_VISIT.test(description)) return [];
  return {
    name: name || title,
    aliases: title,
    // Descriptions usually say where a place is, which is how "the wave arizona" finds it.
    region: `${detail} ${description}`.trim(),
    note: description,
    kind: kind ?? "landmark",
    fame: views / 60,
    score: 0,
    picture: null,
    image,
    latitude,
    longitude,
  };
}

const PHOTON_KINDS: Record<string, PlaceKind> = {
  "natural:peak": "mountain", "natural:volcano": "mountain", "natural:ridge": "mountain",
  "natural:mountain_range": "range", "place:mountain_range": "range", "natural:water": "lake",
  "natural:valley": "canyon", "natural:gorge": "canyon", "waterway:waterfall": "waterfall",
  "boundary:national_park": "park", "boundary:protected_area": "park",
  "leisure:nature_reserve": "park", "leisure:park": "park", "highway:trailhead": "trailhead",
  "highway:path": "trail", "highway:footway": "trail", "highway:bridleway": "trail",
  "highway:track": "trail",
  // Hotels and shops are in the same category, so sights are named one by one.
  "tourism:viewpoint": "landmark", "tourism:attraction": "landmark", "tourism:alpine_hut": "landmark",
  "tourism:wilderness_hut": "landmark", "tourism:camp_site": "landmark", "tourism:picnic_site": "landmark",
}; // prettier-ignore
/** Whole categories that are worth hiking to, even without a kind of their own. */
const LANDMARK_KEYS = new Set(["natural", "waterway", "leisure", "historic", "geological"]);

const photonSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
      properties: z.object({
        osm_key: z.string(),
        osm_value: z.string(),
        name: z.string().optional(),
        state: z.string().optional(),
        country: z.string().optional(),
      }),
    }),
  ),
});

async function searchPhoton(
  text: string,
  near: Coordinates | null,
  signal?: AbortSignal,
): Promise<Match[]> {
  const query = new URLSearchParams({ q: text, limit: "20", lang: "en" });
  if (near) {
    // Rounded, because the service needs a region and not where someone is.
    query.set("lat", near.latitude.toFixed(0));
    query.set("lon", near.longitude.toFixed(0));
  }
  const { features } = await getJson(`${PHOTON_URL}?${query}`, photonSchema, {
    source: "Place search", signal, timeoutMs: 5000, retries: 0, keepMs: DAY_MS,
  }); // prettier-ignore
  return features.flatMap(({ geometry, properties }): Match[] => {
    const { osm_key: key, osm_value: type, name, state, country } = properties;
    const kind =
      PHOTON_KINDS[`${key}:${type}`] ??
      (key === "place" && type !== "house" ? "town" : LANDMARK_KEYS.has(key) ? "landmark" : null);
    if (!kind || !name) return [];
    const [longitude, latitude] = geometry.coordinates;
    const region = [state, country].filter(Boolean).join(", ");
    return [
      {
        name,
        aliases: "",
        region,
        kind,
        latitude,
        longitude,
        fame: 1,
        score: 0,
        picture: null,
        image: null,
        note: "",
      },
    ];
  });
}

/** Endings that people leave out: "Zion" is Zion National Park. */
const SHORTENED =
  / (national park( and preserve)?|national monument|national forest|state park|provincial park|national recreation area|trail)$/;

let names: Promise<Map<string, Match>> | null = null;

/** Every indexed name and its short form. The better known place wins a shared name. */
function loadNames(): Promise<Map<string, Match>> {
  names ??= loadIndex().then(({ items }) => {
    const byName = new Map<string, Match>();
    for (const item of items) {
      const full = words(item.name).join(" ");
      for (const name of new Set([full, full.replace(SHORTENED, "")])) {
        const other = byName.get(name);
        if (!other || other.fame < item.fame) byName.set(name, item);
      }
    }
    return byName;
  });
  return names;
}
