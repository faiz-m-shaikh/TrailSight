/** Recent radar pictures, as timed map tiles. */

import { z } from "zod";

import type { Coordinates } from "@/core/geo";
import { HOUR_MS } from "@/core/weather";
import { getText } from "@/data/http";
import { inUnitedStates } from "@/data/safety";
import { calmTile } from "./radarColors";
import type { ObservedId } from "./views";

export interface ObservedFrame {
  time: number;
  /** Web Mercator tile templates, drawn in order. */
  tiles: string[];
}

export interface ObservedLayer {
  id: ObservedId;
  source: string;
  credit: string;
  maxZoom: number;
  opacity: number;
  /** How long one picture stays valid, because sources publish late. */
  validMs: number;
  covers: (at: Coordinates) => boolean;
  frames: ObservedFrame[];
}

const NOWCOAST = "https://nowcoast.noaa.gov/geoserver/observations/weather_radar/ows";
const RADAR_LAYER = "base_reflectivity_mosaic";

const HISTORY_MS = 5 * HOUR_MS;
/** Sources publish every few minutes. Fewer steps load faster and still show the motion. */
const RADAR_STEP_MS = 20 * 60_000;

export async function loadRadar(now: number, signal?: AbortSignal): Promise<ObservedLayer> {
  const query = "service=WMS&version=1.3.0&request=GetCapabilities";
  const xml = await getText(`${NOWCOAST}?${query}`, { source: "NOAA radar", signal });
  const listed = /<Dimension name="time"[^>]*>([^<]+)</.exec(xml)?.[1] ?? "";
  const times = z.array(z.number()).parse(listed.split(",").map((time) => Date.parse(time.trim())));
  return {
    id: "radar",
    source: "Radar, NOAA",
    credit: "Radar: NOAA nowCOAST",
    maxZoom: 9,
    opacity: 1,
    validMs: RADAR_STEP_MS * 1.6,
    covers: inUnitedStates,
    frames: thin(times, RADAR_STEP_MS, now).map((time) => ({
      time,
      tiles: [
        calmTile(
          `${NOWCOAST}?service=WMS&version=1.3.0&request=GetMap&layers=${RADAR_LAYER}&styles=` +
            `&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256` +
            `&time=${new Date(time).toISOString()}&bbox={bbox-epsg-3857}`,
        ),
      ],
    })),
  };
}

/** Recent times at least `step` apart, counted back from the newest. */
export function thin(times: number[], step: number, now: number): number[] {
  const kept: number[] = [];
  for (const time of [...times].sort((a, b) => b - a)) {
    if (time > now || time < now - HISTORY_MS) continue;
    const previous = kept[kept.length - 1];
    if (previous === undefined || previous - time >= step * 0.95) kept.push(time);
  }
  return kept.reverse();
}

/** The picture to show at a time, or null if the observations do not reach it. */
export function frameAt(layer: ObservedLayer, time: number): number | null {
  const index = layer.frames.findLastIndex((frame) => frame.time <= time);
  if (index === -1) return null;
  return time - layer.frames[index].time <= layer.validMs ? index : null;
}
