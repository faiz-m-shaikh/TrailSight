"use client";

import type { QueryClient } from "@tanstack/react-query";

import { boundsOf, distance, toPosition, type Coordinates } from "@/core/geo";
import type { Place } from "@/core/place";
import { isOwnRoute, type Trail } from "@/core/trail";
import { isKnownHike, loadHikes } from "@/data/hikes";
import { fetchTrailArea, type TrailArea } from "@/data/overpass";
import type { Match } from "@/data/places";
import { isWalk, reopenWalk } from "@/data/walks";
import { useApp } from "@/state/app";
import { useSettings, type Recent } from "@/state/settings";

/** Shared with useTrailArea, so opening a place never downloads the same trails twice. */
export const areaKey = ({ latitude, longitude }: Coordinates) =>
  ["area", latitude.toFixed(2), longitude.toFixed(2)] as const;

export const loadArea = (client: QueryClient, at: Coordinates): Promise<TrailArea> =>
  client.fetchQuery({
    queryKey: areaKey(at),
    queryFn: () => fetchTrailArea(at),
    staleTime: Infinity,
  });

/** `isAlone` leaves out the place it was found at, which nobody asked to see. */
export function openTrail(trail: Trail, isAlone = false): void {
  const { openTrail: open, moveCamera, place } = useApp.getState();
  open(trail);
  moveCamera({ fit: boundsOf(trail.lines) });
  if (isAlone) useApp.setState({ place: null });
  if (isOwnRoute(trail)) return;
  const [longitude, latitude] = trail.lines[0][0];
  const region = (trail.known?.area || place?.region) ?? place?.name ?? "";
  useSettings
    .getState()
    .remember({ name: trail.name, region, kind: "trail", latitude, longitude }, trail.id);
}

/** Opens a well-known hike on its own, without a place around it. */
export async function openKnownHike(id: string): Promise<void> {
  const hike = (await loadHikes()).find((known) => known.id === id);
  if (!hike) return;
  const { openPlace, setTab } = useApp.getState();
  setTab("hike");
  openPlace(null);
  openTrail(hike);
}

/** Opens what someone picked in the search. */
export function openMatch({ trailId, name, kind, latitude, longitude, note, region }: Match): void {
  if (trailId) return void openKnownHike(trailId);
  const place = { name, kind, latitude, longitude, region: note || region };
  useApp.getState().setTab("hike");
  useApp.getState().openPlace(place);
  useSettings.getState().remember(place);
}

/** Reopen something seen before, or shared as a link. Falls back to the place around it. */
export async function reopen(client: QueryClient, seen: Recent): Promise<void> {
  if (seen.trailId && isKnownHike(seen.trailId)) return openKnownHike(seen.trailId);
  const { openPlace } = useApp.getState();
  if (seen.trailId && isWalk(seen.trailId)) {
    const walk = await reopenWalk(seen.trailId, seen.name, seen).catch(() => null);
    if (walk) {
      openPlace(null);
      return openTrail(walk);
    }
  }
  openPlace({ ...seen, kind: seen.trailId ? "point" : seen.kind });
  if (!seen.trailId) return;
  const area = await loadArea(client, seen).catch(() => null);
  const trail = area?.trails.find(({ id, name }) => id === seen.trailId || name === seen.name);
  if (trail) openTrail(trail, true);
}

/** The trail that someone means by a name or a spot on the map. */
export function matchTrail(trails: Trail[], place: Place): Trail | undefined {
  const at = toPosition(place);
  const wanted = place.name.toLowerCase().replace(/ trail$/, "");
  const named = trails.filter(({ name }) => name.toLowerCase().includes(wanted));
  if (named.length > 0) return named[0];
  return trails
    .map((trail) => ({
      trail,
      gap: Math.min(...trail.lines.flat().map((point) => distance(point, at))),
    }))
    .sort((a, b) => a.gap - b.gap)
    .find(({ gap }) => gap < 250)?.trail;
}

/** The trail behind a search result, without opening it. */
export async function findTrail(client: QueryClient, match: Match): Promise<Trail | null> {
  if (match.trailId) {
    return (await loadHikes()).find(({ id }) => id === match.trailId) ?? null;
  }
  return matchTrail((await loadArea(client, match)).trails, match) ?? null;
}
