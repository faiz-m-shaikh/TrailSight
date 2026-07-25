/** Official information about a national park, and which of it applies to a trail or a day. */

import { distance, nearestOnLine, type Line, type Position } from "./geo.ts";
import { words } from "./search.ts";

export interface Cost {
  cost: string;
  title: string;
  note: string;
}

type Week = Record<string, string>;

export interface OpeningHours {
  name: string;
  note: string;
  week: Week;
  seasons: { name: string; from: string; to: string; week: Week }[];
}

export interface ParkAlert {
  title: string;
  text: string;
  category: string;
  url: string | null;
  updated: string;
}

export interface OfficialHike {
  name: string;
  position: Position | null;
  url: string | null;
  about: string;
  duration: string;
  season: string[];
  pets: "yes" | "no" | "leashed";
  petsNote: string;
  reservation: boolean;
  reservationNote: string;
  access: string;
  start: string;
  tips: string;
}

export interface Campground {
  name: string;
  position: Position | null;
  url: string | null;
  reserve: string | null;
  about: string;
  sites: number;
  reservable: number;
  firstCome: number;
  fees: Cost[];
  water: string;
  toilets: string;
  phone: string;
  phoneNote: string;
}

export interface VisitorCenter {
  name: string;
  position: Position | null;
  url: string | null;
  hours: OpeningHours[];
}

export interface ParkingLot {
  name: string;
  position: Position;
  about: string;
  spaces: number;
  accessible: number;
  fees: Cost[];
}

export interface EntryRules {
  timedEntryTitle: string;
  timedEntry: string;
  parkingFee: string;
  /** Whether the annual pass for all national parks and forests is accepted. */
  takesNationalPass: boolean;
}

export interface Park {
  code: string;
  name: string;
  position: Position | null;
  url: string | null;
  about: string;
  weather: string;
  directions: string;
  phone: string;
  fees: Cost[];
  passes: Cost[];
  hours: OpeningHours[];
  updated: string;
  alerts: ParkAlert[];
  hikes: OfficialHike[];
  campgrounds: Campground[];
  centers: VisitorCenter[];
  lots: ParkingLot[];
  rules: EntryRules | null;
}

export interface ParkPlaces {
  code: string;
  name: string;
  places: Position[];
}

/** The index has no borders, so a place belongs to the park that has something this close to it. */
const REACH_M = 9000;

export function parkAt(index: ParkPlaces[], at: Position): ParkPlaces | null {
  let best: { park: ParkPlaces; gap: number } | null = null;
  for (const park of index) {
    for (const place of park.places) {
      // A quick check first, because there are thousands of places.
      if (Math.abs(place[1] - at[1]) > 0.1) continue;
      const gap = distance(place, at);
      if (gap < REACH_M && (!best || gap < best.gap)) best = { park, gap };
    }
  }
  return best?.park ?? null;
}

const GENERIC = new Set("the a of to and at in via from on trail trails hike hiking hikes path loop walk day overlook route for national park".split(" ")); // prettier-ignore
const distinct = (text: string) => words(text).filter((word) => !GENERIC.has(word));

const URGENCY = ["Danger", "Park Closure", "Caution", "Information"];
const rankOf = ({ category }: ParkAlert) => (URGENCY.indexOf(category) + 9) % 9;
/** The most serious first, and before those the ones that name what someone is looking at. */
export function byUrgency(alerts: ParkAlert[], name = ""): ParkAlert[] {
  const named = new Set(alerts.filter((alert) => mentions(alert, name)));
  return alerts.toSorted(
    (a, b) =>
      Number(named.has(b)) - Number(named.has(a)) ||
      rankOf(a) - rankOf(b) ||
      b.updated.localeCompare(a.updated),
  );
}

/** Whether a notice is about one trail rather than something elsewhere in the park. */
export function mentions({ title, text }: ParkAlert, name: string): boolean {
  const wanted = distinct(name);
  const said = new Set(words(`${title} ${text}`));
  return wanted.length > 0 && wanted.every((word) => said.has(word));
}
export const isUrgent = ({ category }: ParkAlert) =>
  category === "Danger" || category === "Park Closure";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** What the sign on the door says for a date like "2026-12-29". */
export function hoursOn({ week, seasons }: OpeningHours, date: string): string | null {
  const day = DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
  const season = seasons.find(({ from, to }) => from && to && from <= date && date <= to);
  return season?.week[day] || week[day] || null;
}

const APPROACH_M = 4500;

/** The park's own page about a trail. The name has to fit, and so does the place. */
export function officialHike(
  hikes: OfficialHike[],
  trail: { name: string; lines: Line[] },
): OfficialHike | null {
  const wanted = distinct(trail.name);
  if (wanted.length === 0) return null;
  // The park gives the trailhead, which can lie well before the stretch that carries the name.
  const isNear = (position: Position) =>
    trail.lines.some((line) =>
      line.length > 1
        ? nearestOnLine(position, line).distance < APPROACH_M
        : distance(position, line[0]) < APPROACH_M,
    );
  return (
    hikes
      .map((hike) => {
        const title = distinct(hike.name);
        const shared = wanted.filter((word) => title.includes(word)).length;
        return { hike, fit: shared / Math.max(Math.min(wanted.length, title.length), 1) };
      })
      .filter(({ hike, fit }) => fit >= 0.99 && (!hike.position || isNear(hike.position)))
      .sort((a, b) => b.fit - a.fit)[0]?.hike ?? null
  );
}
