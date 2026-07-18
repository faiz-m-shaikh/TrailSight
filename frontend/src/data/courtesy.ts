/**
 * Keeps this site a good guest of the free services it depends on.
 *
 * Every visitor calls those services from their own browser, so a careless page would hurt both
 * the visitor and everyone else using the service. Requests to one site are limited in number
 * and spaced out, and when a site says it is busy, all requests to it stop for a while.
 */

interface Manners {
  atOnce: number;
  gapMs: number;
  /** How long it asks to be left alone when it is busy. Browsers cannot always read that. */
  pauseMs?: number;
}

const DEFAULT: Manners = { atOnce: 4, gapMs: 60 };
const BY_HOST: Record<string, Manners> = {
  // Run by volunteers.
  "overpass.private.coffee": { atOnce: 1, gapMs: 1000, pauseMs: 10_000 },
  "tiles.openfreemap.org": { atOnce: 8, gapMs: 0 },
  "photon.komoot.io": { atOnce: 1, gapMs: 350 },
  "api.open-meteo.com": { atOnce: 2, gapMs: 200 },
  "air-quality-api.open-meteo.com": { atOnce: 1, gapMs: 200 },
  "api.weather.gov": { atOnce: 1, gapMs: 300 },
  "en.wikipedia.org": { atOnce: 2, gapMs: 150 },
  "en.wikivoyage.org": { atOnce: 2, gapMs: 150 },
  // Wikimedia allows a browser 200 requests a minute, three at a time.
  "commons.wikimedia.org": { atOnce: 3, gapMs: 60 },
};

const BUSY_STATUS = new Set([429, 503, 504]);
const FIRST_PAUSE_MS = 15_000;
const LONGEST_PAUSE_MS = 5 * 60_000;

export class PausedError extends Error {
  constructor(
    host: string,
    readonly until: number,
  ) {
    super(`${host} is resting`);
  }
}

interface Queue {
  active: number;
  nextStart: number;
  pausedUntil: number;
  strikes: number;
  waiting: (() => void)[];
}

const queues = new Map<string, Queue>();

function queueFor(host: string): Queue {
  let queue = queues.get(host);
  if (!queue) {
    queue = { active: 0, nextStart: 0, pausedUntil: 0, strikes: 0, waiting: [] };
    queues.set(host, queue);
  }
  return queue;
}

/** Runs a request when it is this site's turn. Throws PausedError while the site needs a rest. */
export async function takeTurn(
  url: string,
  signal: AbortSignal | undefined,
  request: () => Promise<Response>,
): Promise<Response> {
  const host = new URL(url, "http://localhost").host;
  const { atOnce, gapMs, pauseMs } = BY_HOST[host] ?? DEFAULT;
  const queue = queueFor(host);

  while (queue.active >= atOnce) {
    await new Promise<void>((resolve) => queue.waiting.push(resolve));
    // Whoever gave up while waiting passes the turn on.
    if (signal?.aborted) {
      queue.waiting.shift()?.();
      signal.throwIfAborted();
    }
  }
  if (Date.now() < queue.pausedUntil) {
    queue.waiting.shift()?.();
    throw new PausedError(host, queue.pausedUntil);
  }
  queue.active += 1;
  try {
    const start = Math.max(Date.now(), queue.nextStart);
    queue.nextStart = start + gapMs;
    if (start > Date.now()) await new Promise((resolve) => setTimeout(resolve, start - Date.now()));
    signal?.throwIfAborted();
    const response = await request();
    if (BUSY_STATUS.has(response.status)) rest(queue, pauseMs, response.headers.get("Retry-After"));
    else queue.strikes = 0;
    return response;
  } finally {
    queue.active -= 1;
    queue.waiting.shift()?.();
  }
}

/** As long as the service asks for, or longer after each refusal in a row where that is unknown. */
function rest(queue: Queue, pauseMs: number | undefined, retryAfter: string | null): void {
  const asked = Number(retryAfter) * 1000 || 0;
  const pause = Math.max(pauseMs ?? FIRST_PAUSE_MS * 2 ** queue.strikes, asked);
  queue.pausedUntil = Date.now() + Math.min(pause, LONGEST_PAUSE_MS);
  queue.strikes += 1;
}

/** For tests. */
export const resetCourtesy = () => queues.clear();
