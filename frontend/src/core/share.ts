/** Links that open a trail for someone else. */

import type { Coordinates, Line } from "./geo.ts";
import type { Trail } from "./trail.ts";

/** `base` is the address the site runs at right now, so links follow it to a new domain. */
export function trailLink(base: string, trail: Pick<Trail, "id" | "name">, route: Line): string {
  const url = new URL(base);
  const [longitude, latitude] = route[0];
  url.hash = "";
  url.search = new URLSearchParams({
    trail: trail.id,
    name: trail.name,
    at: `${latitude.toFixed(4)},${longitude.toFixed(4)}`,
  }).toString();
  return url.href;
}

export interface SharedTrail extends Coordinates {
  trailId: string;
  name: string;
}

const LONGEST_NAME = 120;
/** A route relation or a way of OpenStreetMap, one of our well-known hikes, or a walk to a point. */
const TRAIL_ID = /^([rw]\d{1,15}|h-[a-z0-9-]{2,60}|p--?[\d.]{3,9}_-?[\d.]{3,9})$/;

/** What a link points to, or null for a plain visit or a broken link. */
export function readLink(href: string): SharedTrail | null {
  const { searchParams } = new URL(href);
  const trailId = searchParams.get("trail") ?? "";
  const at = searchParams.get("at")?.split(",").map(Number);
  if (!TRAIL_ID.test(trailId) || at?.length !== 2 || !at.every(Number.isFinite)) return null;
  const [latitude, longitude] = at;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const name = (searchParams.get("name") ?? "").slice(0, LONGEST_NAME);
  return { trailId, name: name || "Shared trail", latitude, longitude };
}
