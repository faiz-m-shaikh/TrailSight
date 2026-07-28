/**
 * Understanding by meaning, entirely on the visitor's device.
 *
 * This is an extra, never a requirement: without it Atlas uses keywords. It starts only when a
 * question needs it, and stays off on data-saving or slow connections and small devices.
 */

import { TOPICS, type Topic } from "@/core/atlas";
import { siteUrl } from "@/data/site";

const FIRST_LOAD_MS = 25_000;
const LATER_MS = 20_000;
const MIN_TOPIC_MATCH = 0.45;

/** One plain question for each topic, to compare new questions with. */
const EXAMPLES: Partial<Record<Topic, string>> = {
  find: "Can you suggest a trail for me to hike?",
  pack: "What gear and clothes should I bring?",
  see: "What sights and views are along the way?",
  stay: "Where can I spend the night nearby?",
  food: "Where can I get a meal around here?",
  water: "Is there drinking water on the trail?",
  access: "How do I get to the trailhead and where do I park?",
  weather: "Will the weather be good for this?",
  timing: "When should I set off and how long will it take?",
  difficulty: "How hard is this for an average person?",
  dogs: "Can my dog come along?",
  permit: "Do I need a permit or to pay a fee?",
  safety: "Is it dangerous, and what should I watch out for?",
  help: "Where is the nearest hospital?",
  length: "What is the distance of this trail?",
  signal: "Will my phone have reception?",
  closures: "Is anything closed right now?",
  photos: "What does this place look like?",
  explore: "Can I walk through it virtually?",
  sky: "Can I see stars or the northern lights tonight?",
  season: "What time of year is best and when is it crowded?",
  draw: "Can I draw my own route on the map?",
  compare: "Which of these two trails is better?",
  about: "What is the history and nature of this place?",
};

interface Connection {
  saveData?: boolean;
  effectiveType?: string;
}

export function modelAllowed(): boolean {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return false;
  const device = navigator as Navigator & { connection?: Connection; deviceMemory?: number };
  const { saveData, effectiveType = "4g" } = device.connection ?? {};
  return !saveData && effectiveType === "4g" && (device.deviceMemory ?? 8) >= 4;
}

let worker: Worker | null = null;
const loaded = { meaning: false, answers: false };
let broken = false;
let nextId = 0;
const known = new Map<string, number[]>();

async function embed(texts: string[]): Promise<number[][] | null> {
  if (broken || !modelAllowed()) return null;
  const missing = [...new Set(texts.filter((text) => !known.has(text)))];
  if (missing.length > 0) {
    const vectors = await askWorker<number[][]>({ texts: missing }).catch(() => null);
    if (!vectors) {
      // One failure is enough. Trying again would only make every answer slow.
      broken = true;
      worker?.terminate();
      worker = null;
      return null;
    }
    missing.forEach((text, i) => known.set(text, vectors[i]));
  }
  return texts.map((text) => known.get(text)!);
}

function askWorker<T>(request: { texts: string[]; question?: string }): Promise<T> {
  const model = request.question ? "answers" : "meaning";
  worker ??= new Worker(siteUrl("ai/semantic-worker.js"), { type: "module" });
  const current = worker;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      current.removeEventListener("message", listen);
      current.removeEventListener("error", fail);
    };
    const fail = () => {
      finish();
      reject(new Error("The language model is not available."));
    };
    const listen = ({ data }: MessageEvent<{ id: number; result?: T }>) => {
      if (data.id !== id) return;
      if (!data.result) return fail();
      finish();
      loaded[model] = true;
      resolve(data.result);
    };
    const timer = setTimeout(fail, loaded[model] ? LATER_MS : FIRST_LOAD_MS);
    current.addEventListener("message", listen);
    current.addEventListener("error", fail);
    current.postMessage({ id, ...request });
  });
}

/** Vectors have length one, so their product is the similarity of meaning. */
export const similarity = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);

export async function topicByMeaning(question: string): Promise<Topic | null> {
  const topics = TOPICS.filter((topic) => topic in EXAMPLES);
  const vectors = await embed([question, ...topics.map((topic) => EXAMPLES[topic]!)]);
  if (!vectors) return null;
  const [asked, ...examples] = vectors;
  const scores = examples.map((example) => similarity(asked, example));
  const best = scores.indexOf(Math.max(...scores));
  return scores[best] >= MIN_TOPIC_MATCH ? topics[best] : null;
}

/**
 * How well each text answers a question. Above 0 it most likely does, below -5 it does not.
 * Null when the model is not available.
 */
export async function scoreAnswers(question: string, texts: string[]): Promise<number[] | null> {
  if (broken || !modelAllowed() || texts.length === 0) return null;
  const scores = await askWorker<number[]>({ texts, question }).catch(() => null);
  if (!scores) {
    broken = true;
    worker?.terminate();
    worker = null;
  }
  return scores;
}
