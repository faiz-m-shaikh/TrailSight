/** What Atlas, the hiking assistant, understands and how it chooses what to say. No network here. */

import { words, wordMatch } from "./search.ts";
import type { Suitability } from "./suitability.ts";

export const TOPICS = [
  "find", "pack", "see", "stay", "food", "water", "access", "weather", "timing", "difficulty",
  "dogs", "permit", "safety", "help", "photos", "explore", "sky", "season", "draw", "compare",
  "about", "chat", "sun", "signal", "thirst", "transit", "length", "height", "trails", "features", "closures",
] as const; // prettier-ignore
export type Topic = (typeof TOPICS)[number];

/** These are only ever recognised by their wording, see questions.ts. */
const BY_WORDING = {
  chat: [], sun: [], signal: [], thirst: [], transit: [], length: [], height: [], trails: [],
  features: [], closures: [],
}; // prettier-ignore

/** Phrases score by length, so "northern lights" beats "light". */
const PHRASES: Record<Topic, string[]> = {
  find: ["find", "suggest", "recommend", "where should i hike", "where can i hike", "looking for", "ideas", "hike near", "hikes near", "trails near", "hike in", "plan a hike", "easy hike", "short hike", "day hike"],
  pack: ["pack", "bring", "gear", "wear", "clothes", "clothing", "equipment", "boots", "shoes", "jacket", "checklist", "what do i need", "should i take"],
  see: ["see", "view", "views", "highlight", "highlights", "sights", "landmark", "landmarks", "worth seeing", "scenery", "attractions", "look out for", "what is there"],
  stay: ["stay", "sleep", "hotel", "hotels", "motel", "lodge", "lodging", "camp", "camping", "campsite", "campsites", "campground", "campgrounds", "overnight", "accommodation", "hut", "hostel", "airbnb"],
  food: ["eat", "food", "restaurant", "restaurants", "lunch", "dinner", "breakfast", "cafe", "coffee", "groceries", "supermarket", "drink after", "beer"],
  water: ["water", "refill", "drink", "drinking water", "stream", "filter", "thirsty", "how much water"],
  access: ["get there", "park my car", "parking", "drive", "directions", "trailhead", "bus", "shuttle", "transport", "how do i get", "start point"],
  weather: ["weather", "rain", "snow", "wind", "windy", "cold", "hot", "forecast", "temperature", "conditions", "sunny", "storm", "should i go", "is it good", "tomorrow", "today", "this weekend"],
  timing: ["what time", "when should i start", "how long", "start", "sunrise", "sunset", "finish", "before dark", "time does it take", "daylight", "leave"],
  difficulty: ["hard", "difficult", "difficulty", "steep", "easy", "beginner", "beginners", "kids", "children", "family", "fit", "challenging", "climb", "elevation", "my mom", "elderly", "stroller", "wheelchair", "exposed", "scary"],
  dogs: ["dog", "dogs", "puppy", "pet", "pets", "leash"],
  permit: ["permit", "permits", "lottery", "fee", "fees", "ticket", "tickets", "pass", "reservation", "reserve", "cost", "entrance", "price", "allowed"],
  safety: ["safe", "safety", "danger", "dangerous", "bear", "bears", "snake", "snakes", "wildfire", "fire", "fires", "avalanche", "smoke", "alert", "alerts", "risk", "alone", "solo", "mountain lion"],
  help: ["hospital", "hospitals", "doctor", "clinic", "pharmacy"],
  photos: ["photo", "photos", "picture", "pictures", "image", "images", "what does it look like", "show me"],
  explore: ["3d", "walk it", "virtual", "street view", "explore", "fly over", "preview", "tour"],
  sky: ["aurora", "northern lights", "stars", "stargazing", "milky way", "moon", "night sky", "planet", "planets", "constellation", "constellations", "shooting stars", "meteor", "meteors", "meteor shower", "bortle", "light pollution", "jupiter", "saturn", "venus", "mars"],
  draw: ["draw a route", "draw my own", "create a route", "make a route", "build a route", "custom route", "own route", "plan my own route"],
  compare: ["compare", "comparison", "versus", "vs", "which is better", "side by side"],
  season: ["best time of year", "best time to visit", "best time to go", "best time to hike", "when to visit", "when to go", "time of year", "best month", "season", "in winter", "in summer", "in spring", "in autumn", "in fall", "crowded", "busy", "crowds", "quiet"],
  about: ["history", "geology", "why is it called", "name", "tell me about", "about", "who", "formed", "animals", "wildlife", "plants", "flowers", "facts"],
  ...BY_WORDING,
}; // prettier-ignore

export interface Understood {
  topic: Topic;
  score: number;
}

/** Every topic a question touches, strongest first. Forgives typos through wordMatch. */
/** Questions about facts, whatever else they mention: "who first climbed it" is not about effort. */
const FACT =
  /^\s*(who|why|how (tall|high|old|deep|big|large|wide|was|were|did|is it called)|when (was|were|did)|what (animals|plants|wildlife|birds|trees|kind|type|rock|does .* mean|is the (height|elevation|history|name)))\b/i;
/** Common in questions about something else, so they only count when nothing else fits. */
const WEAK = new Set([
  "see",
  "name",
  "about",
  "who",
  "start",
  "today",
  "tomorrow",
  "allowed",
  "take",
]);

export function understandTopics(text: string): Understood[] {
  if (FACT.test(text)) return [{ topic: "about", score: 5 }];
  const said = text.toLowerCase().normalize("NFKD").replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean); // prettier-ignore
  return TOPICS.map((topic) => ({
    topic,
    score: PHRASES[topic].reduce((sum, phrase) => sum + phraseScore(said, phrase.split(" ")), 0),
  }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
}

function phraseScore(said: string[], phrase: string[]): number {
  for (let start = 0; start + phrase.length <= said.length; start++) {
    const matches = phrase.map(
      (word, i) =>
        // Prefix matching would turn "seen" into "see", so only near-identical words count.
        word === said[start + i] ||
        (word.length > 4 && said[start + i].length > 4 && wordMatch(said[start + i], word) >= 0.75),
    );
    if (matches.every(Boolean)) {
      return phrase.length === 1 && WEAK.has(phrase[0]) ? 0.4 : phrase.length ** 1.6;
    }
  }
  return 0;
}

const NAME =
  "[A-Z][\\p{L}'’.-]*(?:\\s+(?:(?:of|the|and|del|de|la|du)(?=\\s)|[A-Z0-9][\\p{L}\\d'’.-]*))*";
/** A name, and the wider area after it, which tells apart places that share a name. */
const NAMED = new RegExp(
  `\\b(?:for|to|at|in|near|around|about|of|up|on|visit|climb|hike|is|are|does|was)\\s+(?:the\\s+)?(${NAME})(?:(?:,|\\s+in|\\s+near)\\s+(${NAME}))?`,
  "u",
);
const NOT_A_PLACE =
  /^(I|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December)$/;

/** The place a question names: "do I need a permit for The Wave in Arizona?" */
export function namedPlace(text: string): string | null {
  const [, name, area] = NAMED.exec(text) ?? [];
  if (!name || NOT_A_PLACE.test(name)) return null;
  const trimmed = name.replace(/\s+(of|the|and|de|la|du)$/i, "");
  return area && !NOT_A_PLACE.test(area) ? `${trimmed}, ${area}` : trimmed;
}

/** Split into sentences, keeping things like "St. Mary" and "3.5 km" together. */
export const sentencesOf = (text: string): string[] =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[^.!?\s][^.!?\s]{2,}[.!?]["”)]?)\s+(?=[A-Z0-9“"(])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 20);

export interface PackingInput {
  hours: number;
  low: number | null;
  high: number | null;
  rainChance: number | null;
  snowDepthLikely: boolean;
  hazards: Suitability["hazards"];
  climb: number;
  maxElevation: number;
  litres: number;
  finishesNearDark: boolean;
  hasWaterOnRoute: boolean;
  isBeginnerGroup: boolean;
  withDog: boolean;
  /** Writes a temperature or height in the units someone uses. */
  say: { temperature: (celsius: number) => string; height: (meters: number) => string };
}

export interface PackingItem {
  item: string;
  why: string;
}

/** Always the essentials, then only what this day on this trail calls for, with the reason. */
export function packingList(input: PackingInput): PackingItem[] {
  const { hours, low, high, rainChance, hazards, climb, maxElevation, litres, say } = input;
  const has = (code: string) => hazards.some((hazard) => hazard.code === code);
  const items: (PackingItem | false)[] = [
    { item: `${litres} litres of water each`, why: `about ${hours.toFixed(1)} hours of walking` },
    { item: "Phone with this route saved as GPX", why: "signal is often missing on trails" },
    {
      item: hours > 4 ? "Lunch and extra snacks" : "Snacks",
      why: hours > 4 ? "a long day needs real food" : "keeps energy steady",
    },
    { item: "Small first aid kit", why: "blisters and scrapes" },
    (hours > 3 || climb > 400) && {
      item: "Broken-in hiking shoes with grip",
      why: climb > 50 ? `${say.height(climb)} of climbing` : "uneven ground for hours",
    },
    input.finishesNearDark && { item: "Headlamp", why: "you finish close to dark" },
    low !== null && low < 12 && { item: "Warm layer", why: `down to ${say.temperature(low)}` },
    low !== null && low < 3 && { item: "Gloves and a hat", why: "near or below freezing" },
    maxElevation > 2400 && {
      item: "Extra layer for the top",
      why: `${say.height(maxElevation)} is colder and windier`,
    },
    rainChance !== null &&
      rainChance > 25 && { item: "Rain jacket", why: `${Math.round(rainChance)}% chance of rain` },
    (has("strong_gusts") || has("damaging_gusts")) && {
      item: "Windproof shell",
      why: "strong gusts are forecast",
    },
    (has("snowfall") || input.snowDepthLikely) && {
      item: "Traction for your shoes",
      why: "snow or ice is likely",
    },
    (has("very_high_uv") || (high !== null && high > 24) || maxElevation > 2500) && {
      item: "Sunscreen, sunglasses and a sun hat",
      why: "strong sun",
    },
    input.hasWaterOnRoute &&
      hours > 4 && { item: "Water filter", why: "there is water on the route to refill from" },
    climb > 700 && { item: "Trekking poles", why: "easier on the knees going down" },
    input.isBeginnerGroup && {
      item: "More snacks and spare time than you think",
      why: "new hikers and kids set the pace",
    },
    input.withDog && {
      item: "Leash, bowl and water for your dog",
      why: "dogs overheat before people do",
    },
  ];
  return items.filter((item) => item !== false);
}

export interface Passage {
  text: string;
  source: string;
  url: string;
}

/** Split guide text into short pieces that can be quoted. */
export function toPassages(
  sections: { page: string; heading: string; text: string; url: string }[],
): Passage[] {
  return sections.flatMap(({ page, heading, text, url }) => {
    const sentences = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [text];
    const passages: Passage[] = [];
    for (let i = 0; i < sentences.length; i += 2) {
      const quote = sentences
        .slice(i, i + 3)
        .join(" ")
        .trim();
      if (quote.length > 50) passages.push({ text: quote, source: `${page}, ${heading}`, url });
    }
    return passages;
  });
}

const TOPIC_HINTS: Partial<Record<Topic, string>> = {
  permit: "permit permits lottery fee fees pass reservation entrance ticket",
  season: "season crowded busiest best time winter summer spring visitors",
  safety: "danger dangerous careful caution warning deaths flood heat bears",
  about: "formed history named geology known erosion eroded created",
  access: "road drive parking shuttle bus highway miles entrance",
};
/** Words that carry a question but say nothing about its subject. */
const ASKING = new Set(
  "what should do if i we you see get when how is are the a an to for of in on my me can could would treat about tell does did was were which who why with and or at it its be there this that any some have has first best good need want time much many".split(
    " ",
  ),
);

const stem = (word: string) => word.replace(/(ings?|ed|es|s|e)$/, "");

/** The words that say what a question is about. */
export const contentWords = (question: string): string[] =>
  words(question).filter((word) => word.length > 2 && !ASKING.has(word));

/** Whether a text is about the same thing. Being about the same place is not enough. */
export function sharesSubject(subject: string[], text: string): boolean {
  if (subject.length === 0) return true;
  const said = new Set(words(text).map(stem));
  return subject.some((word) => said.has(stem(word)));
}

/** What to look up for a question that is not about a place. */
export const subjectOf = (question: string): string =>
  words(question)
    .filter((word) => !ASKING.has(word))
    .join(" ");

const COMMON = new Set(
  "the a an of to in is are and or for on at it be do i my with what how there can this that from you we".split(
    " ",
  ),
);

/** Best passages by rare shared words (BM25). Good when question and text use the same terms. */
export function rankPassages(
  question: string,
  passages: Passage[],
  topic?: Topic,
): { passage: Passage; score: number }[] {
  const wanted = words(`${question} ${topic ? (TOPIC_HINTS[topic] ?? "") : ""}`).filter(
    (word) => !COMMON.has(word),
  );
  const documents = passages.map(({ text, source }) => words(`${text} ${source}`));
  const average = documents.reduce((sum, d) => sum + d.length, 0) / Math.max(documents.length, 1);
  const rarity = new Map(
    [...new Set(wanted.map(stem))].map((word) => {
      const containing = documents.filter((d) => d.some((w) => stem(w) === word)).length;
      return [word, Math.log(1 + (documents.length - containing + 0.5) / (containing + 0.5))];
    }),
  );
  return passages
    .map((passage, i) => {
      const score = [...rarity].reduce((sum, [word, idf]) => {
        const count = documents[i].filter((w) => stem(w) === word).length;
        return (
          sum +
          (idf * count * 2.2) / (count + 1.2 * (0.25 + (0.75 * documents[i].length) / average))
        );
      }, 0);
      return { passage, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
}
