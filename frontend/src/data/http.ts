/** Fetching from public APIs: timeouts, limited retries, validation and a polite local cache. */

import type { z } from "zod";

import { PausedError, takeTurn } from "./courtesy.ts";

export class SourceError extends Error {
  readonly source: string;

  constructor(source: string, reason: string) {
    super(`${source} ${reason}`);
    this.name = "SourceError";
    this.source = source;
  }
}

interface RequestOptions {
  /** Shown to people when the request fails, for example "NOAA". */
  source: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  /** Wait this long in all for a service that is busy, instead of giving up. */
  patienceMs?: number;
  /** Keep the response on this device for this long, across visits. */
  keepMs?: number;
}

const CACHE_NAME = "trailsight-v1";
const STORED_AT = "x-stored-at";
const LONGEST_WAIT_MS = 5000;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export async function getJson<T>(
  url: string,
  schema: z.ZodType<T>,
  options: RequestOptions,
): Promise<T> {
  const response = await getResponse(url, options);
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new SourceError(options.source, "sent data in an unexpected format.");
  return parsed.data;
}

export async function getText(url: string, options: RequestOptions): Promise<string> {
  return (await getResponse(url, options)).text();
}

export async function getBytes(url: string, options: RequestOptions): Promise<ArrayBuffer> {
  return (await getResponse(url, options)).arrayBuffer();
}

async function getResponse(url: string, options: RequestOptions): Promise<Response> {
  const { keepMs } = options;
  const stored = keepMs ? await readCache(url) : null;
  if (stored && Date.now() - stored.storedAt < keepMs!) return stored.response;
  try {
    const response = await fetchWithRetry(url, options);
    if (keepMs) await writeCache(url, response.clone());
    return response;
  } catch (error) {
    // An older copy of something slow to change beats an error.
    if (stored && error instanceof SourceError) return stored.response;
    throw error;
  }
}

async function fetchWithRetry(url: string, options: RequestOptions): Promise<Response> {
  const { source, signal, timeoutMs = 12_000, retries = 1, patienceMs = 0 } = options;
  const giveUpAt = Date.now() + patienceMs;
  for (let attempt = 0; ; attempt++) {
    let reason: string;
    try {
      const response = await takeTurn(url, signal, () => {
        const timeout = AbortSignal.timeout(timeoutMs);
        return fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      });
      if (response.ok) return response;
      reason = response.status === 429 ? "is busy. Try again in a minute." : "is not responding.";
      if (!RETRYABLE.has(response.status)) throw new SourceError(source, reason);
    } catch (error) {
      if (signal?.aborted || error instanceof SourceError) throw error;
      if (error instanceof PausedError) {
        if (error.until > giveUpAt)
          throw new SourceError(source, "is busy. Try again in a minute.");
        await sleep(error.until - Date.now());
        continue;
      }
      reason = "cannot be reached.";
    }
    if (attempt >= retries && Date.now() >= giveUpAt) throw new SourceError(source, reason);
    await sleep(Math.min(600 * 2 ** attempt, LONGEST_WAIT_MS));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readCache(url: string): Promise<{ response: Response; storedAt: number } | null> {
  // Private windows and insecure origins have no cache storage.
  if (!("caches" in globalThis)) return null;
  try {
    const response = await (await caches.open(CACHE_NAME)).match(url);
    return response ? { response, storedAt: Number(response.headers.get(STORED_AT)) } : null;
  } catch {
    return null;
  }
}

async function writeCache(url: string, response: Response): Promise<void> {
  if (!("caches" in globalThis)) return;
  try {
    const headers = new Headers({ [STORED_AT]: String(Date.now()) });
    const body = await response.arrayBuffer();
    await (await caches.open(CACHE_NAME)).put(url, new Response(body, { headers }));
  } catch {
    // Storage can be full or blocked. The app works without it.
  }
}
