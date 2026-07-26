/** Recognises what a question asks for when its wording leaves no doubt. Checked before anything else. */

import type { Topic } from "./atlas.ts";

const DIRECT: [Topic, RegExp][] = [
  ["chat", /^\W*(hi|hello|hey|yo|thanks?( you)?|thx|cool|great|ok(ay)?|good (morning|evening|afternoon)|bye)\b.{0,24}$/i],
  ["chat", /\b(who are you|what (can|do) you do|are you (an? )?(ai|bot|human)|tell me a joke|sing|write (me )?a (poem|song))\b/i],
  ["compare", /\b(compare|versus|vs\.?|which is (better|harder|easier|longer))\b/i],
  ["sun", /\b(sunrise|sunset|sun ?(set|rise)s?|(get|gets|getting) (dark|light)|first light|last light|golden hour)\b/i],
  ["signal", /\b(cell|phone|mobile|cellular)\b.{0,12}\b(service|signal|reception|coverage|work)|\b(signal|reception|wi-?fi)\b/i],
  ["pack", /\b(pack|packing|gear|checklist|what (should|do) i (bring|wear|take|need to bring))\b/i],
  ["dogs", /\b(dogs?|pupp(y|ies)|pets?)\b/i],
  ["thirst", /\bhow much water\b/i],
  ["transit", /\b(shuttles?|bus(es)?|public transport(ation)?|train)\b/i],
  ["timing", /\bhow long (does|will|would|do|did|should)\b|\bhow much time\b|\bwhen should (i|we) (start|leave|set off)\b|\bwhat time should\b/i],
  ["length", /\bhow (long|far) (is|are)\b|\bhow many (miles|km|kilomet)|\b(total )?(distance|length)\b|\b(a )?loop\b|\bout and back\b/i],
  ["height", /\bhow (high|tall)\b|\bhighest point\b|\b(elevation|altitude|vertical)\b|\bhow much (climb|up)/i],
  ["trails", /\b(best|top|popular|famous|recommended?|good|great|nice|easy|easiest|hard|hardest|short|long|beginner|which|what|any|list|show)\b[^?.!]*\b(trails|hikes|walks|trail here|hike here)\b|\bbest (trail|hike)\b/i],
  ["trails", /\b(trails|hikes|walks)\b[^?.!]*\b(under|over|less than|shorter|longer|for (kids|beginners|families|dogs))\b/i],
  ["features", /\b(waterfalls?|lakes?|bridges?|rivers?|streams?|viewpoints?|summits?|peaks?|mountains?|shelters?|huts?)\b[^?.!]*\b(pass|along|cross|here|nearby|near|there|on (the|this))\b|\b(are|is) there (any |a )?(waterfalls?|lakes?|bridges?|viewpoints?|shelters?|huts?)\b/i],
  ["permit", /\b(permits?|lottery|fees?|tickets?|entrance|reservations?|how much does it cost|is it free|cost)\b/i],
  ["closures", /\b(clos(ed|ures?)|open (today|now|in|this|right now)|is (it|the (park|road|trail)) open|alerts?)\b/i],
]; // prettier-ignore

export const directTopic = (text: string): Topic | null =>
  DIRECT.find(([, pattern]) => pattern.test(text))?.[0] ?? null;

const KM_PER_MILE = 1.609344;

/** A distance someone mentions, in metres: "a 10 mile hike", "under 5 km". */
export function spokenDistance(text: string): number | null {
  const [, amount, unit] = /(\d+(?:\.\d+)?)[\s-]*(miles?|mi|km|kilomet(?:er|re)s?|k)\b/i.exec(text) ?? []; // prettier-ignore
  if (!amount) return null;
  return Number(amount) * (unit.toLowerCase().startsWith("mi") ? KM_PER_MILE : 1) * 1000;
}

export interface TrailWishes {
  longest: number | null;
  shortest: number | null;
  difficulty: "easy" | "hard" | null;
  kids: boolean;
  dogs: boolean;
  feature: "waterfall" | "lake" | "peak" | null;
}

export function readTrailWishes(text: string): TrailWishes {
  const meters = spokenDistance(text);
  const isMinimum = /\b(over|more than|longer than|at least)\b/i.test(text);
  const kids = /\b(kids?|child(ren)?|famil(y|ies)|toddlers?|stroller)\b/i.test(text);
  return {
    longest: meters !== null && !isMinimum ? meters : /\bshort\b/i.test(text) ? 5000 : null,
    shortest: meters !== null && isMinimum ? meters : /\blong\b/i.test(text) ? 12_000 : null,
    difficulty: /\b(easy|easiest|beginners?|gentle)\b/i.test(text) || kids
      ? "easy"
      : /\b(hard|hardest|challenging|strenuous|difficult)\b/i.test(text) ? "hard" : null,
    kids,
    dogs: /\bdogs?\b/i.test(text),
    feature: /\bwaterfalls?\b/i.test(text)
      ? "waterfall"
      : /\blakes?\b/i.test(text) ? "lake" : /\b(peaks?|summits?|views?)\b/i.test(text) ? "peak" : null,
  }; // prettier-ignore
}

/** The two names in "compare Angels Landing and Observation Point". */
export function comparedNames(text: string): [string, string] | null {
  const plain = text.replace(/[?.!]+$/, "");
  const [, first, second] =
    /\bcompare\s+(?:the\s+)?(.+?)\s+(?:and|with|to|vs\.?|versus)\s+(?:the\s+)?(.+)$/i.exec(plain) ??
    /(?:^|\b(?:is|harder|easier|better|longer),?:?\s+)(?:the\s+)?([A-Z].+?)\s+(?:or|vs\.?|versus)\s+(?:the\s+)?(.+)$/.exec(plain) ??
    []; // prettier-ignore
  return first && second ? [first.trim(), second.trim()] : null;
}
