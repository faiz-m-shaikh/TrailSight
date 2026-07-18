/** Which trails around a place are the well-known ones. */

import { distance, type Position } from "./geo.ts";
import { words } from "./search.ts";
import type { Trail } from "./trail.ts";

export interface KnownSight {
  title: string;
  views: number;
  latitude: number;
  longitude: number;
}

const GENERIC = new Set([
  "trail",
  "trails",
  "path",
  "hike",
  "loop",
  "route",
  "the",
  "to",
  "of",
  "and",
]);
/** Articles about whole regions say nothing about one trail inside them. */
const TOO_BROAD =
  /\b(range|national park|national monument|wilderness|forest|county|plateau|volcano)\b/i;
/** A trail the park itself recommends counts like one that a few thousand people read about. */
export const OFFICIAL_BONUS = 6000;

const PASSES_WITHIN_M = 300;
const PASSING_SHARE = 0.25;
const distinct = (text: string) =>
  words(text.replace(/\(.*?\)/g, "")).filter((w) => !GENERIC.has(w));

/** Monthly readers of articles named like the trail, plus a share for sights it passes. */
export function trailFame(
  trail: Trail,
  sights: KnownSight[],
): { fame: number; sight: KnownSight | null } {
  const name = distinct(trail.name);
  let [fame, sight]: [number, KnownSight | null] = [0, null];
  let passing = 0;
  // Climbing routes draw many readers but suit few hikers.
  const suited = trail.facts.difficulty === "expert" ? 0.02 : 1;
  for (const candidate of sights) {
    if (TOO_BROAD.test(candidate.title)) continue;
    const title = distinct(candidate.title);
    const sameName =
      name.length > 0 &&
      title.length > 0 &&
      (title.every((word) => name.includes(word)) || name.every((word) => title.includes(word)));
    const near = passes(trail, [candidate.longitude, candidate.latitude]);
    if (sameName && candidate.views > fame) {
      [fame, sight] = [candidate.views, candidate];
    } else if (near) {
      passing += candidate.views * PASSING_SHARE;
      sight ??= candidate;
    }
  }
  return { fame: (fame + passing) * suited, sight };
}

/** Whether a trail carries the name of a place, so that searching for it leads there. */
export function isNamesake(trail: Trail, place: string): boolean {
  const [name, wanted] = [distinct(trail.name), distinct(place)];
  return wanted.length > 0 && wanted.every((word) => name.includes(word));
}

const passes = (trail: Trail, at: Position) =>
  trail.lines.some((line) =>
    line.some((point, i) => i % 2 === 0 && distance(point, at) < PASSES_WITHIN_M),
  );
