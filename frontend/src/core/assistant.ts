/** A short guided conversation: it asks what it does not know yet, then suggests trails. */

import type { Facility } from "../data/overpass.ts";
import { distance, type Position } from "./geo.ts";
import type { Trail } from "./trail.ts";

export type Effort = "short" | "half" | "full";
export type Wish = "water" | "summit" | "dog" | "any";

export interface Wishes {
  where: string | null;
  day: number | null;
  effort: Effort | null;
  wish: Wish | null;
}

export interface Question {
  id: keyof Wishes;
  text: string;
  choices: { label: string; value: string }[];
}

export const NO_WISHES: Wishes = { where: null, day: null, effort: null, wish: null };

/** Trail length in km that suits each amount of time, walked out and back. */
const EFFORT_KM: Record<Effort, [low: number, high: number]> = {
  short: [1, 4],
  half: [3, 8],
  full: [7, 16],
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Pull everything useful out of free text, such as "easy hike near Moab on Saturday". */
export function understand(text: string, today: Date): Partial<Wishes> {
  const lower = text.toLowerCase();
  const found: Partial<Wishes> = {};
  const weekday = WEEKDAYS.findIndex((day) => lower.includes(day));
  if (/\btoday\b/.test(lower)) found.day = 0;
  else if (/\btomorrow\b/.test(lower)) found.day = 1;
  else if (weekday !== -1) found.day = (weekday - today.getDay() + 7) % 7;
  if (/\b(easy|short|kids?|quick|hour or two)\b/.test(lower)) found.effort = "short";
  else if (/\b(half[ -]day|moderate|few hours)\b/.test(lower)) found.effort = "half";
  else if (/\b(full[ -]day|all day|hard|long|challeng\w+)\b/.test(lower)) found.effort = "full";
  if (/\bdogs?\b/.test(lower)) found.wish = "dog";
  else if (/\b(waterfall|lake|river)s?\b/.test(lower)) found.wish = "water";
  else if (/\b(summit|peak|views?)s?\b/.test(lower)) found.wish = "summit";
  const place =
    /\b(?:near|in|around|at)\s+(.+?)(?=\s+(?:on|this|today|tomorrow|with|for)\b|[,.?!]|$)/i;
  const where = place.exec(text)?.[1].trim();
  if (where && !/^(here|me|the (morning|afternoon))$/i.test(where)) found.where = where;
  return found;
}

export function nextQuestion(wishes: Wishes, today: Date): Question | null {
  if (wishes.where === null) {
    return {
      id: "where",
      text: "Where would you like to hike? Type a place, park or mountain.",
      choices: [{ label: "Where the map is now", value: "here" }],
    };
  }
  if (wishes.day === null) {
    const name = (offset: number) =>
      new Date(today.getTime() + offset * 86_400_000).toLocaleDateString("en", { weekday: "long" });
    return {
      id: "day",
      text: "Which day are you going?",
      choices: [0, 1, 2, 3, 4].map((offset) => ({
        label: offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : name(offset),
        value: String(offset),
      })),
    };
  }
  if (wishes.effort === null) {
    return {
      id: "effort",
      text: "How much time do you have?",
      choices: [
        { label: "An hour or two", value: "short" },
        { label: "Half a day", value: "half" },
        { label: "All day", value: "full" },
      ],
    };
  }
  if (wishes.wish === null) {
    return {
      id: "wish",
      text: "Anything you are hoping for?",
      choices: [
        { label: "Lake or waterfall", value: "water" },
        { label: "A summit", value: "summit" },
        { label: "Bringing a dog", value: "dog" },
        { label: "No preference", value: "any" },
      ],
    };
  }
  return null;
}

export interface Suggestion {
  trail: Trail;
  reasons: string[];
}

export function suggestTrails(
  trails: Trail[],
  facilities: Facility[],
  wishes: Wishes,
): Suggestion[] {
  const [low, high] = EFFORT_KM[wishes.effort ?? "half"];
  const wanted = { water: ["lake", "waterfall"], summit: ["peak"] }[wishes.wish as string] ?? [];
  return trails
    .map((trail) => {
      const km = trail.length / 1000;
      const reasons = [`${km.toFixed(1)} km one way`];
      let score = km >= low && km <= high ? 3 : km > high * 1.5 || km < low * 0.6 ? -4 : 0;
      const close = facilities.find(
        ({ kind, position }) => wanted.includes(kind) && isNear(trail, position),
      );
      if (close) {
        score += 3;
        reasons.push(`passes ${close.name ?? `a ${close.kind}`}`);
      }
      const { difficulty, dogs } = trail.facts;
      if (difficulty) reasons.push(`rated ${difficulty}`);
      if (wishes.effort === "short" && (difficulty === "hard" || difficulty === "expert"))
        score -= 5;
      if (difficulty === "expert") score -= 2;
      if (wishes.wish === "dog") {
        if (dogs === "no") score -= 10;
        else if (dogs) {
          score += 3;
          reasons.push(dogs === "leashed" ? "dogs on a leash" : "dogs allowed");
        } else reasons.push("dog rules not recorded");
      }
      return { trail, reasons, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

const isNear = (trail: Trail, position: Position) =>
  trail.lines.some((line) =>
    line.some((point, index) => index % 3 === 0 && distance(point, position) < 350),
  );
