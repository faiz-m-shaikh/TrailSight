import { distance, toPosition, type Coordinates } from "@/core/geo";
import type { Facility } from "@/data/overpass";

const NEAR_START_M = 1500;

/** Where to drive to: the parking or trailhead closest to the start, or else the start itself. */
export function arrivalPoint(
  start: Coordinates,
  facilities: Facility[],
): { at: Coordinates; name: string | null } {
  const [closest] = facilities
    .filter(({ kind }) => kind === "parking" || kind === "trailhead")
    .map((facility) => ({ facility, away: distance(facility.position, toPosition(start)) }))
    .filter(({ away }) => away < NEAR_START_M)
    .sort((a, b) => a.away - b.away);
  if (!closest) return { at: start, name: null };
  const [longitude, latitude] = closest.facility.position;
  return { at: { latitude, longitude }, name: closest.facility.name };
}

/** Opens the map app of the device. Only the destination is passed on, and only when tapped. */
export function directionsUrl({ latitude, longitude }: Coordinates): string {
  const place = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return isApple
    ? `https://maps.apple.com/?daddr=${place}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
}
