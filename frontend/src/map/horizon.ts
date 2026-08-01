/** How high the land rises around a trail, so that the camera can always look over it. */

import { METERS_PER_DEGREE, type Position } from "@/core/geo";
import type { Track } from "@/core/tour";
import { fetchElevations } from "@/data/terrain";

const STOPS = 60;
const DIRECTIONS = 16;
/** Land farther away than this would have to be a kilometre higher to get in the way. */
const DISTANCES_M = [70, 140, 260, 450, 750, 1200, 1900];
/** Degrees left between the line of sight and the land below it. */
const MARGIN = 5;
/** Degrees from straight down. */
const LOWEST_PITCH = 18;
const RADIANS = Math.PI / 180;

/** The flattest view from a direction, at a share of the way, that nothing stands in front of. */
export type PitchLimit = (share: number, bearing: number) => number;

export async function surveyHorizon(track: Track, exaggeration: number): Promise<PitchLimit> {
  const stops = Array.from({ length: STOPS }, (_, i) => track.positionAt(i / (STOPS - 1)));
  const spots = stops.flatMap((stop) => [stop, ...around(stop)]);
  const heights = await fetchElevations(spots);
  const each = 1 + DIRECTIONS * DISTANCES_M.length;
  const limits = stops.map((_, stop) =>
    Array.from({ length: DIRECTIONS }, (_, direction) => {
      const first = stop * each;
      const angles = DISTANCES_M.map((away, i) => {
        const height = heights[first + 1 + direction * DISTANCES_M.length + i];
        return Math.atan(((height - heights[first]) * exaggeration) / away) / RADIANS;
      });
      return Math.max(90 - Math.max(...angles, 0) - MARGIN, LOWEST_PITCH);
    }),
  );
  return (share, bearing) => {
    // The camera stands behind the dot, looking along the bearing.
    const turn = ((((bearing + 180) % 360) + 360) % 360) / (360 / DIRECTIONS);
    const at = Math.min(Math.max(share, 0), 1) * (STOPS - 1);
    const [stop, side] = [Math.floor(at), Math.floor(turn)];
    // The lowest of the neighbours, because what stands in the way is not eased in between.
    return Math.min(
      ...[stop, Math.min(stop + 1, STOPS - 1)].flatMap((s) =>
        [side, side + 1].map((d) => limits[s][d % DIRECTIONS]),
      ),
    );
  };
}

function around([longitude, latitude]: Position): Position[] {
  const perDegree = METERS_PER_DEGREE * Math.cos(latitude * RADIANS);
  return Array.from({ length: DIRECTIONS }, (_, direction) => {
    const angle = direction * (360 / DIRECTIONS) * RADIANS;
    return DISTANCES_M.map((away): Position => [
      longitude + (Math.sin(angle) * away) / perDegree,
      latitude + (Math.cos(angle) * away) / METERS_PER_DEGREE,
    ]);
  }).flat();
}
