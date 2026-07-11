/** Geographic calculations. Positions are [longitude, latitude] in degrees, as in GeoJSON. */

export type Position = [longitude: number, latitude: number];
export type Line = Position[];

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** West and east may lie outside ±180 when a view crosses the date line. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export const MAX_MERCATOR_LATITUDE = 85.0511;

const EARTH_RADIUS_M = 6_371_008.8;
export const METERS_PER_DEGREE = 111_320;
const RADIANS = Math.PI / 180;

export const toPosition = ({ longitude, latitude }: Coordinates): Position => [longitude, latitude];

export function distance(a: Position, b: Position): number {
  const [lat1, lat2] = [a[1] * RADIANS, b[1] * RADIANS];
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(((b[0] - a[0]) * RADIANS) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Direction from one position to another, in degrees clockwise from north. */
export function bearing(from: Position, to: Position): number {
  const [lat1, lat2] = [from[1] * RADIANS, to[1] * RADIANS];
  const turn = (to[0] - from[0]) * RADIANS;
  const east = Math.sin(turn) * Math.cos(lat2);
  const north = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(turn);
  return (Math.atan2(east, north) / RADIANS + 360) % 360;
}

/** The shortest turn from one direction to another: negative is left, positive is right. */
export const turnBetween = (from: number, to: number): number => ((to - from + 540) % 360) - 180;

export function lineLength(line: Line): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distance(line[i - 1], line[i]);
  return total;
}

export function boundsAround({ latitude, longitude }: Coordinates, radius: number): Bounds {
  const dLat = radius / METERS_PER_DEGREE;
  const dLon = dLat / Math.max(Math.cos(latitude * RADIANS), 0.01);
  return {
    west: longitude - dLon,
    south: Math.max(latitude - dLat, -90),
    east: longitude + dLon,
    north: Math.min(latitude + dLat, 90),
  };
}

export function boundsOf(lines: Line[]): Bounds {
  const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const line of lines) {
    for (const [longitude, latitude] of line) {
      bounds.west = Math.min(bounds.west, longitude);
      bounds.east = Math.max(bounds.east, longitude);
      bounds.south = Math.min(bounds.south, latitude);
      bounds.north = Math.max(bounds.north, latitude);
    }
  }
  return bounds;
}

export function padBounds(bounds: Bounds, meters: number): Bounds {
  const center = { latitude: (bounds.south + bounds.north) / 2, longitude: 0 };
  const { north, east } = boundsAround(center, meters);
  const [dLat, dLon] = [north - center.latitude, east];
  return {
    west: bounds.west - dLon,
    south: bounds.south - dLat,
    east: bounds.east + dLon,
    north: bounds.north + dLat,
  };
}

/** Distance from a point to the nearest place on a line, and how far along the line that is. */
export function nearestOnLine(point: Position, line: Line): { distance: number; along: number } {
  // A flat projection centred on the point is accurate at the scale of a trail.
  const scaleX = METERS_PER_DEGREE * Math.cos(point[1] * RADIANS);
  const project = ([lon, lat]: Position) => [
    (lon - point[0]) * scaleX,
    (lat - point[1]) * METERS_PER_DEGREE,
  ];
  let best = { distance: Infinity, along: 0 };
  let travelled = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = project(line[i - 1]);
    const [bx, by] = project(line[i]);
    const [dx, dy] = [bx - ax, by - ay];
    const squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.min(Math.max(-(ax * dx + ay * dy) / squared, 0), 1);
    const gap = Math.hypot(ax + t * dx, ay + t * dy);
    const length = Math.sqrt(squared);
    if (gap < best.distance) best = { distance: gap, along: travelled + t * length };
    travelled += length;
  }
  return best;
}

/** The point on any of the lines that is closest to a position. */
export function nearestPoint(point: Position, lines: Line[]): Position | null {
  const scale = Math.cos(point[1] * RADIANS);
  let best: { gap: number; at: Position } | null = null;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const [dx, dy] = [(b[0] - a[0]) * scale, b[1] - a[1]];
      const [px, py] = [(point[0] - a[0]) * scale, point[1] - a[1]];
      const squared = dx * dx + dy * dy;
      const t = squared === 0 ? 0 : Math.min(Math.max((px * dx + py * dy) / squared, 0), 1);
      const gap = Math.hypot(px - dx * t, py - dy * t);
      if (best && gap >= best.gap) continue;
      best = { gap, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    }
  }
  return best?.at ?? null;
}

/** Evenly spaced points along a line, both ends included. */
export function resample(line: Line, count: number): { along: number; position: Position }[] {
  const total = lineLength(line);
  if (line.length < 2 || count < 2 || total === 0) return [{ along: 0, position: line[0] }];
  const points: { along: number; position: Position }[] = [];
  let segment = 1;
  let travelled = 0;
  let length = distance(line[0], line[1]);
  for (let i = 0; i < count; i++) {
    const along = (total * i) / (count - 1);
    while (travelled + length < along && segment < line.length - 1) {
      travelled += length;
      segment += 1;
      length = distance(line[segment - 1], line[segment]);
    }
    const t = length === 0 ? 0 : Math.min((along - travelled) / length, 1);
    const [start, end] = [line[segment - 1], line[segment]];
    points.push({
      along,
      position: [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t],
    });
  }
  return points;
}

/** Drop points that deviate less than `tolerance` metres (Douglas-Peucker). */
export function simplify(line: Line, tolerance: number): Line {
  if (line.length < 3) return line;
  const ends: Line = [line[0], line[line.length - 1]];
  let farthest = 0;
  let index = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const gap = nearestOnLine(line[i], ends).distance;
    if (gap > farthest) [farthest, index] = [gap, i];
  }
  if (farthest <= tolerance) return ends;
  return [
    ...simplify(line.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplify(line.slice(index), tolerance),
  ];
}

export function mercatorY(latitude: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (latitude * RADIANS) / 2));
}

export function wrapLongitude(longitude: number): number {
  return ((((longitude + 180) % 360) + 360) % 360) - 180;
}

export function formatCoordinates({ latitude, longitude }: Coordinates): string {
  const lat = `${Math.abs(latitude).toFixed(4)}° ${latitude >= 0 ? "N" : "S"}`;
  const lon = `${Math.abs(longitude).toFixed(4)}° ${longitude >= 0 ? "E" : "W"}`;
  return `${lat}, ${lon}`;
}

const DEGREES = String.raw`(\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″]|'')\s*)?`;
const COORDINATES = new RegExp(
  String.raw`^\s*([NS])?\s*(-)?${DEGREES}([NS])?\s*[,;\s]\s*([EW])?\s*(-)?${DEGREES}([EW])?\s*$`,
  "i",
);

/** Reads "46.02, 7.75", "46.02 N 7.75 E" or "46°1'12\"N 7°45'0\"E". Latitude comes first. */
export function parseCoordinates(text: string): Coordinates | null {
  const match = COORDINATES.exec(text);
  if (!match) return null;
  const read = (group: number, negative: string): number => {
    const [before, minus, degrees, minutes, seconds, after] = match.slice(group, group + 6);
    const size = Number(degrees) + Number(minutes ?? 0) / 60 + Number(seconds ?? 0) / 3600;
    return minus || (before ?? after)?.toUpperCase() === negative ? -size : size;
  };
  const [latitude, longitude] = [read(1, "S"), read(7, "W")];
  // Whole numbers are more likely a house number or a year than a place.
  if (!/[.°NSEW]/i.test(text) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** Counts how often a line to the east crosses the outline. Odd means inside. */
export function isInside({ longitude, latitude }: Coordinates, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[x1, y1], [x2, y2]] = [ring[i], ring[j]];
    const crosses = y1 > latitude !== y2 > latitude;
    if (crosses && longitude < ((x2 - x1) * (latitude - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}
