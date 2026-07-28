/**
 * Saves the map around a trail on the device. public/sw.js serves it when there is no signal.
 * Only the area of one trail is saved, at the pace of someone browsing the map.
 */

import { boundsOf, padBounds, type Bounds, type Position } from "@/core/geo";
import type { Trail } from "@/core/trail";
import { tileAt } from "@/core/tiles";
import { siteUrl } from "./site";
import { TERRAIN_URL } from "./terrain";

const PREFIX = "trailsight-offline-";
const MAP_TILES = "https://tiles.openfreemap.org/planet";
const FONTS = "https://tiles.openfreemap.org/fonts";
const FONT_NAMES = ["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];
const FONT_RANGES = ["0-255", "256-511", "8192-8447", "9472-9727"];
const MARGIN_M = 1500;
const MAP_ZOOMS = [6, 14] as const;
const TERRAIN_ZOOMS = [8, 13] as const;
const MAX_TILES = 700;
const AT_ONCE = 4;

export function tilesIn(bounds: Bounds, [from, to]: readonly [number, number]) {
  const tiles: { z: number; x: number; y: number }[] = [];
  for (let z = from; z <= to; z++) {
    const topLeft = tileAt([bounds.west, bounds.north] as Position, z);
    const bottomRight = tileAt([bounds.east, bounds.south] as Position, z);
    for (let x = topLeft.x; x <= bottomRight.x; x++) {
      for (let y = topLeft.y; y <= bottomRight.y; y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

const fill = (template: string, { z, x, y }: { z: number; x: number; y: number }) =>
  template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));

export async function saveOffline(
  trail: Trail,
  onProgress: (share: number) => void,
): Promise<void> {
  if (!("caches" in globalThis)) throw new Error("This browser cannot save maps.");
  const bounds = padBounds(boundsOf(trail.lines), MARGIN_M);
  const description = await fetch(MAP_TILES);
  if (!description.ok) throw new Error("The map could not be downloaded. Try again later.");
  const { tiles } = (await description.clone().json()) as { tiles: string[] };
  const urls = [
    ...tilesIn(bounds, MAP_ZOOMS).map((tile) => fill(tiles[0], tile)),
    ...tilesIn(bounds, TERRAIN_ZOOMS).map((tile) => fill(TERRAIN_URL, tile)),
    ...FONT_NAMES.flatMap((name) =>
      FONT_RANGES.map((range) => `${FONTS}/${encodeURIComponent(name)}/${range}.pbf`),
    ),
    siteUrl("vendor/maplibre/maplibre-gl-worker.mjs"),
    siteUrl("vendor/maplibre/maplibre-gl-shared.mjs"),
  ];
  if (urls.length > MAX_TILES)
    throw new Error("This trail is too long to save. Export the GPX file instead.");

  const cache = await caches.open(PREFIX + trail.id);
  await cache.put(MAP_TILES, description);
  let [done, failed] = [0, 0];
  const queue = [...urls];
  const work = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      const response = await fetch(url).catch(() => null);
      if (response?.ok) await cache.put(url, response);
      // Empty sea or missing glyphs answer with an error and are not worth stopping for.
      else failed += 1;
      onProgress(++done / urls.length);
    }
  };
  await Promise.all([keepSite(), ...Array.from({ length: AT_ONCE }, work)]);
  if (failed > urls.length / 4) {
    await caches.delete(PREFIX + trail.id);
    throw new Error("The connection was lost. Please try again.");
  }
}

/** Must match the name in public/sw.js. */
const SHELL = "trailsight-shell-1";

/**
 * Keeps the site itself. The service worker only sees requests made after it has started, so on
 * a first visit the page, its scripts and its fonts would otherwise be missing.
 */
export async function keepSite(): Promise<void> {
  if (!("caches" in globalThis)) return;
  const cache = await caches.open(SHELL);
  const loaded = performance
    .getEntriesByType("resource")
    .map(({ name }) => name)
    .filter((url) => url.startsWith(location.origin) && !url.includes("/data/fields/"));
  const page = new URL(siteUrl(""), location.origin).href;
  await Promise.all(
    [...new Set([page, ...loaded])].map(async (url) => {
      if (await cache.match(url)) return;
      const response = await fetch(url).catch(() => null);
      if (response?.ok) await cache.put(url, response);
    }),
  );
}

export const removeOffline = (id: string) => caches.delete(PREFIX + id);
export const isOffline = async (id: string) => "caches" in globalThis && caches.has(PREFIX + id);
