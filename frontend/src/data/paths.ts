/** Paths and roads of an area, read from the same tiles the map draws. */

import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { z } from "zod";

import { PathNetwork, type PathKind, type PathPiece } from "@/core/network";
import { mercatorY, type Line, type Position } from "@/core/geo";
import { SourceError, getBytes, getJson } from "./http";
import type { Element } from "./overpass";
import { joinCuts, readElements } from "./tileElements";

const SOURCE = "OpenFreeMap";
const DAY_MS = 24 * 3_600_000;
/** The most detailed tiles there are, about 2 km wide. */
const ZOOM = 14;
const SCALE = 2 ** ZOOM;
/** Enough for about 12 by 12 km. Larger areas would take too long on a phone. */
export const MAX_TILES = 49;
const MAX_KEPT = 160;
/** Units across a tile. */
const EXTENT = 4096;
const EQUATOR_M = 40_075_017;

const KINDS: Record<string, PathKind> = {
  path: "trail",
  track: "trail",
  minor: "road",
  service: "road",
  tertiary: "road",
};
const HIGHWAYS: Record<string, PathKind> = { secondary: "road", primary: "road", trunk: "road" };
/** Indoor or private ground that is not a way to walk on. */
const LEFT_OUT = new Set(["platform", "corridor"]);

export interface TileRange {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const column = (longitude: number) => ((longitude + 180) / 360) * SCALE;
const row = (latitude: number) => (0.5 - mercatorY(latitude) / (2 * Math.PI)) * SCALE;

export function tilesFor(positions: Position[], margin = 0.35): TileRange {
  const [xs, ys] = [positions.map((p) => column(p[0])), positions.map((p) => row(p[1]))];
  return {
    left: Math.floor(Math.min(...xs) - margin),
    right: Math.floor(Math.max(...xs) + margin),
    top: Math.floor(Math.min(...ys) - margin),
    bottom: Math.floor(Math.max(...ys) + margin),
  };
}

/** Metres that so many tiles reach. They cover less ground towards the poles. */
export const tileReach = (tiles: number, latitude: number) =>
  (tiles * EQUATOR_M * Math.cos((latitude * Math.PI) / 180)) / SCALE;

export const tileCount = ({ left, top, right, bottom }: TileRange) =>
  (right - left + 1) * (bottom - top + 1);

let template: Promise<string> | null = null;
function tileUrl(): Promise<string> {
  template ??= getJson(
    "https://tiles.openfreemap.org/planet",
    z.object({ tiles: z.array(z.string()).min(1) }),
    { source: SOURCE, keepMs: DAY_MS },
  )
    .then(({ tiles }) => tiles[0])
    .catch((error: unknown) => {
      template = null;
      throw error;
    });
  return template;
}

export interface LandTile {
  paths: PathPiece[];
  /** Larger roads, which nobody should be led along but many trails start from. */
  highways: Line[];
  /** Named trails and places. */
  elements: Element[];
}

const loaded = new Map<string, Promise<LandTile>>();

/** Paths of whole tiles, so neighbouring requests share what is already here. */
export async function fetchNetwork(range: TileRange): Promise<PathNetwork> {
  if (tileCount(range) > MAX_TILES) {
    throw new SourceError(SOURCE, "cannot cover that much ground at once.");
  }
  return new PathNetwork((await loadRange(range)).flatMap(({ paths }) => paths));
}

export const fetchHighways = async (range: TileRange): Promise<Line[]> =>
  (await loadRange(range)).flatMap(({ highways }) => highways);

/** Named trails and places, for when Overpass is busy. */
export async function fetchElements(range: TileRange): Promise<Element[]> {
  if (tileCount(range) > MAX_TILES) {
    throw new SourceError(SOURCE, "cannot cover that much ground at once.");
  }
  return joinCuts((await loadRange(range)).flatMap(({ elements }) => elements));
}

function loadRange(range: TileRange): Promise<LandTile[]> {
  const tiles: Promise<LandTile>[] = [];
  for (let x = range.left; x <= range.right; x++) {
    for (let y = range.top; y <= range.bottom; y++) tiles.push(loadLand(x, y));
  }
  return Promise.all(tiles);
}

/** One tile of the most detailed level, about 2 km wide. */
function loadLand(x: number, y: number): Promise<LandTile> {
  const key = `${x}/${y}`;
  const known = loaded.get(key);
  if (known) return known;
  const loading = tileUrl()
    .then((url) =>
      getBytes(
        url.replace("{z}", String(ZOOM)).replace("{x}", String(x)).replace("{y}", String(y)),
        { source: SOURCE, keepMs: 30 * DAY_MS },
      ),
    )
    .then((bytes) => readTile(bytes, x, y));
  loading.catch(() => loaded.delete(key));
  loaded.set(key, loading);
  if (loaded.size > MAX_KEPT) loaded.delete(loaded.keys().next().value!);
  return loading;
}

function readTile(bytes: ArrayBuffer, x: number, y: number): LandTile {
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(bytes)));
  return {
    paths: readPaths(layers.transportation, x, y, KINDS),
    highways: readPaths(layers.transportation, x, y, HIGHWAYS).map(({ line }) => line),
    elements: readElements(layers, positionIn(x, y, EXTENT), clip),
  };
}

type Layer = VectorTile["layers"][string] | undefined;

/** Where a point of a tile lies on Earth. */
const positionIn =
  (x: number, y: number, extent: number) =>
  (px: number, py: number): Position => {
    const mercator = Math.PI * (1 - (2 * (y + py / extent)) / SCALE);
    return [
      ((x + px / extent) / SCALE) * 360 - 180,
      (Math.atan(Math.sinh(mercator)) * 180) / Math.PI,
    ];
  };

function readPaths(
  layer: Layer,
  x: number,
  y: number,
  kinds: Record<string, PathKind>,
): PathPiece[] {
  if (!layer) return [];
  const { extent } = layer;
  const toPosition = positionIn(x, y, extent);
  const pieces: PathPiece[] = [];
  for (let index = 0; index < layer.length; index++) {
    const feature = layer.feature(index);
    const kind = kinds[String(feature.properties.class)];
    if (!kind || feature.type !== 2 || LEFT_OUT.has(String(feature.properties.subclass))) continue;
    if (feature.properties.access === "no" && !feature.properties.foot) continue;
    for (const part of feature.loadGeometry()) {
      for (const line of clip(part, extent)) {
        pieces.push({ kind, line: line.map(([px, py]) => toPosition(px, py)) });
      }
    }
  }
  return pieces;
}

/** Tiles overlap a little. Cutting at the border keeps a path from being there twice. */
export function clip(points: { x: number; y: number }[], extent: number): Line[] {
  const lines: Line[] = [];
  let current: Line = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    let [enter, leave] = [0, 1];
    for (const [start, change] of [
      [a.x, dx],
      [a.y, dy],
    ]) {
      if (change === 0) {
        if (start < 0 || start > extent) leave = -1;
        continue;
      }
      const [first, second] = [-start / change, (extent - start) / change];
      enter = Math.max(enter, Math.min(first, second));
      leave = Math.min(leave, Math.max(first, second));
    }
    if (enter >= leave) continue;
    if (current.length === 0 || enter > 0) {
      if (current.length > 1) lines.push(current);
      current = [[a.x + dx * enter, a.y + dy * enter]];
    }
    current.push([a.x + dx * leave, a.y + dy * leave]);
    if (leave < 1) {
      lines.push(current);
      current = [];
    }
  }
  if (current.length > 1) lines.push(current);
  return lines;
}
