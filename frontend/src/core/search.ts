/**
 * Finds places by name despite typos, accents, word order and different wording, and puts the
 * best-known match first.
 */

export interface Searchable {
  name: string;
  aliases: string;
  region: string;
  /** Anything that grows with how well known a place is. Compared on a log scale. */
  fame: number;
}

/** Short forms found both in what people type and in place names. */
const SHORT_FORMS: Record<string, string> = {
  mt: "mount", mtn: "mountain", mtns: "mountains", np: "national park", natl: "national",
  st: "saint", pk: "peak", pt: "point", cyn: "canyon",
}; // prettier-ignore

/** Only expanded in searches. In place names, "az" and "co" are usually words of other languages. */
const STATES: Record<string, string> = {
  az: "arizona", ut: "utah", ca: "california", co: "colorado", wa: "washington", wy: "wyoming",
  nm: "new mexico", nh: "new hampshire", ny: "new york", mt: "montana", uk: "united kingdom",
}; // prettier-ignore

/** Words that describe what someone wants to do rather than where. They never block a match. */
const FILLER = new Set(["the", "a", "of", "to", "in", "at", "near", "and", "hike", "hikes",
  "hiking", "trail", "trails", "trailhead", "loop", "walk", "path", "de", "la", "du"]); // prettier-ignore

export function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’.]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .flatMap((word) => (SHORT_FORMS[word] ?? word).split(" "));
}

/** Words of a search. A state's short form counts when it follows a name, as in "wave az". */
export function queryWords(text: string): string[] {
  const typed = text
    .trim()
    .toLowerCase()
    .split(/[\s,]+/);
  const state = typed.length > 1 ? STATES[typed[typed.length - 1]] : undefined;
  return state ? [...words(typed.slice(0, -1).join(" ")), ...state.split(" ")] : words(text);
}

/** Edits needed to turn one word into another, counting swapped neighbours as one. */
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let [beforeLast, last]: [number[], number[]] = [
    [],
    Array.from({ length: b.length + 1 }, (_, i) => i),
  ];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
    }
    if (Math.min(...row) > limit) return limit + 1;
    [beforeLast, last] = [last, row];
  }
  return last[b.length];
}

const allowedTypos = (word: string) => (word.length < 4 ? 0 : word.length < 7 ? 1 : 2);

/** 1 for the same word, less for a beginning or a likely typo, 0 for no match. */
export function wordMatch(query: string, target: string): number {
  if (query === target) return 1;
  if (query.length > 1 && target.startsWith(query))
    return 0.8 + (0.15 * query.length) / target.length;
  const limit = allowedTypos(query);
  if (limit === 0) return 0;
  const edits = editDistance(query, target, limit);
  // Mistyped first letters are rare, so those need the rest to be a closer match.
  if (edits > limit || (query[0] !== target[0] && edits > 1)) return 0;
  return 0.78 - 0.14 * edits;
}

interface Prepared {
  name: string[];
  other: string[];
  region: string[];
}

/** Neighbouring words as one, because people write "halfdome" and "bridal veil". */
const joined = (list: string[]) => list.slice(1).map((word, i) => list[i] + word);

export const prepare = ({ name, aliases, region }: Searchable): Prepared => ({
  name: words(name),
  other: [...words(aliases), ...joined(words(name))],
  region: words(region),
});

/** Part of many full names, and usually left out when searching: "yosemite", "matterhorn". */
const KIND_NAMES = new Set(["national", "state", "park", "monument", "mountain", "mount", "falls"]);

/** "Narrows" and "The Narrows" are the same name. */
const bare = (list: string[]) => list.filter((word) => !ARTICLES.has(word)).join(" ");
const ARTICLES = new Set(["the", "a", "la", "le", "el", "of", "trail"]);

/** Someone who types a whole name means exactly that place. */
const EXACT_BONUS = 1.45;
/** And whoever adds "trail" means the trail rather than the mountain it is named after. */
const TRAIL_BONUS = 1.95;

/** How well a place answers a query, from 0 to about 1. Zero when an important word is absent. */
export function relevance(query: string[], place: Prepared): number {
  if (bare(query) === bare(place.name)) {
    const isWhole = query.includes("trail") && query.join() === place.name.join();
    return isWhole ? TRAIL_BONUS : EXACT_BONUS;
  }
  let best = answers(query, place);
  // Each pair of neighbours could also be one word in the name.
  for (let i = 1; i < query.length; i++) {
    const together = [...query.slice(0, i - 1), query[i - 1] + query[i], ...query.slice(i + 1)];
    if (place.name.includes(query[i - 1] + query[i])) {
      best = Math.max(best, answers(together, place) * 0.97);
    }
  }
  return best;
}

function answers(query: string[], place: Prepared): number {
  const wanted = query.filter((word) => !FILLER.has(word));
  const important = wanted.length > 0 ? wanted : query;
  let total = 0;
  let inName = 0;
  for (const word of important) {
    const best = (targets: string[], weight: number) =>
      targets.reduce((top, target) => Math.max(top, wordMatch(word, target) * weight), 0);
    const [name, other, region] = [
      best(place.name, 1),
      best(place.other, 0.85),
      best(place.region, 0.7),
    ];
    const score = Math.max(name, other, region);
    if (score === 0) return 0;
    if (Math.max(name, other) >= region) inName += 1;
    total += score;
  }
  // "Arizona" alone should not list everything in Arizona.
  if (inName === 0) return 0;
  const spare = place.name.filter(
    (word) =>
      !FILLER.has(word) && !KIND_NAMES.has(word) && !important.some((q) => wordMatch(q, word) > 0),
  ).length;
  return (total / important.length) * (1 - Math.min(0.12 * spare, 0.4));
}

/** Someone looking at a region most likely means the place there, unless another is far better known. */
const NEARBY_BONUS = 0.4;
const NEARBY_KM = 150;
export const nearness = (kilometres: number) =>
  1 + NEARBY_BONUS * Math.exp(-((kilometres / NEARBY_KM) ** 2));

const FAME_WEIGHT = 0.11;
export const rank = (match: number, fame: number) =>
  match * (1 + FAME_WEIGHT * Math.log2(1 + fame));

const ITEMS_PER_STEP = 1200;

/** A prepared collection that can be searched in a few milliseconds. */
export class SearchIndex<T extends Searchable> {
  private entries: { item: T; prepared: Prepared }[] = [];
  /** Entries by each word in their names, so a query only looks at likely ones. */
  private byWord = new Map<string, number[]>();

  constructor(readonly items: readonly T[]) {
    this.add(0, items.length);
  }

  /** The same, but in short steps, so that the page stays responsive meanwhile. */
  static async build<T extends Searchable>(items: readonly T[]): Promise<SearchIndex<T>> {
    const index = new SearchIndex<T>([]);
    (index as { items: readonly T[] }).items = items;
    for (let start = 0; start < items.length; start += ITEMS_PER_STEP) {
      index.add(start, start + ITEMS_PER_STEP);
      await new Promise((resolve) => setTimeout(resolve));
    }
    return index;
  }

  private add(start: number, end: number): void {
    for (const item of this.items.slice(start, end)) {
      const prepared = prepare(item);
      const index = this.entries.push({ item, prepared }) - 1;
      for (const word of new Set([...prepared.name, ...prepared.other])) {
        const known = this.byWord.get(word);
        if (known) known.push(index);
        else this.byWord.set(word, [index]);
      }
    }
  }

  /** `weigh` can favour some items, for example those close by. */
  search(
    text: string,
    limit: number,
    weigh: (item: T) => number = () => 1,
  ): { item: T; score: number }[] {
    const query = queryWords(text);
    const important = query.filter((word) => !FILLER.has(word));
    const wanted = important.length > 0 ? [...important, ...joined(query)] : query;
    const likely = new Set<number>();
    for (const [word, indexes] of this.byWord) {
      if (wanted.some((q) => wordMatch(q, word) > 0)) {
        for (const index of indexes) likely.add(index);
      }
    }
    return [...likely]
      .map((index) => {
        const { item, prepared } = this.entries[index];
        return { item, score: rank(relevance(query, prepared), item.fame) * weigh(item) };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}
