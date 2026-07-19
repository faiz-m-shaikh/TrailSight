/** Finds the roads and trails that a park's closure notices are about, so they can be marked. */

import type { ParkAlert } from "./parks.ts";
import { words } from "./search.ts";

const CLOSED = /\b(closed|closures?|closing|no access|impassable|washed out|shut)\b/i;
/** Not closed now, or not for people on foot. */
const NOT_NOW =
  /\b(re-?open(s|ed|ing)?|now open|is open|are open|remains? open|lifted|may|might|could|possible|intermittent|if|when|check|vehicles? over)\b/i;
/** Say what something is rather than which one. */
const GENERIC = new Set("trail trails road roads drive street highway path loop scenic route way the to of".split(" ")); // prettier-ignore
/** What can follow the name of a trail when the trail itself is meant. */
const FOLLOWS_TRAIL = new Set(["trail", "path", "loop", "track", "closed", "closure", "is", "remains", "has", "will", "due", "until", undefined]); // prettier-ignore
/** Something else beside it is meant, as in "the boardwalk along the River Trail". */
const BESIDE = new Set(["along", "near", "from", "off", "via", "beside", "past"]);
const FOLLOWS_ROAD = new Set(["road", "drive", "highway", "street"]);

export type WayKind = "trail" | "road";

/**
 * Whether a sentence names a trail or road. The words around the name decide: "West Rim Trailhead"
 * is not the West Rim Trail, and "Watchman Campground" not the Watchman Trail.
 */
function names(sentence: string, name: string, kind: WayKind): boolean {
  const own = words(name).filter((word) => !GENERIC.has(word));
  if (own.length === 0) return false;
  const said = words(sentence);
  return said.some((_, start) => {
    if (!own.every((word, i) => said[start + i] === word)) return false;
    const before = said[start - 1] === "the" ? said[start - 2] : said[start - 1];
    if (BESIDE.has(before)) return false;
    const next = said[start + own.length];
    if (kind === "trail") return FOLLOWS_TRAIL.has(next);
    const isRoadTo = said
      .slice(Math.max(start - 3, 0), start)
      .join(" ")
      .endsWith("road to");
    return FOLLOWS_ROAD.has(next) || isRoadTo;
  });
}

/** The notice that says a road or trail is closed, or null. */
export function closureOf(name: string, alerts: ParkAlert[], kind: WayKind): ParkAlert | null {
  const isAbout = (sentence: string) =>
    CLOSED.test(sentence) && !NOT_NOW.test(sentence) && names(sentence, name, kind);
  return (
    alerts.find(({ title, text }) => [title, ...text.split(/(?<=[.!?])\s+/)].some(isAbout)) ?? null
  );
}
