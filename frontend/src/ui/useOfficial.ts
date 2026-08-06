"use client";

import { useMemo } from "react";

import type { Coordinates } from "@/core/geo";
import { officialHike, type OfficialHike, type Park } from "@/core/parks";
import { permitsFor } from "@/core/permits";
import type { Trail } from "@/core/trail";
import { usePark } from "./useHike";

/** The park's own entry for a trail. A drawn route can run along several that the park describes. */
export function officialFor(park: Park | null | undefined, trail: Trail): OfficialHike | null {
  if (!park) return null;
  const names = [trail.name, ...(trail.follows ?? [])];
  return names.map((name) => officialHike(park.hikes, { name, lines: trail.lines })).find(Boolean) ?? null; // prettier-ignore
}

/** What the park around a trail says about it, and what has to be arranged beforehand. */
export function useOfficial(trail: Trail, at: Coordinates) {
  const { data } = usePark(at);
  const park = data ?? null;
  return useMemo(() => {
    const official = officialFor(park, trail);
    return { park, official, permits: permitsFor(park, official, trail.known?.permit) };
  }, [park, trail]);
}
