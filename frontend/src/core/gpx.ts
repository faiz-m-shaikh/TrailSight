/** GPX 1.1 export and import, for GPS watches, phones and other hiking apps. */

import { lineLength, type Line, type Position } from "./geo.ts";
import type { NamedPoint } from "./trail.ts";

const LONGEST_NAME = 60;
/** The file leaves the site, so what it is for goes with it. */
const CAUTION =
  "For planning only, not for navigation. It can be wrong or out of date. Follow signs and closures, and hike at your own risk.";

export interface GpxWaypoint {
  name: string;
  /** Garmin symbol name, which other apps also recognise. */
  symbol: string;
  position: Position;
  elevation?: number | null;
}

export interface GpxDocument {
  name: string;
  description: string;
  segments: { position: Position; elevation: number | null; time?: number }[][];
  waypoints: GpxWaypoint[];
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const escapeXml = (text: string) => text.replace(/[&<>"']/g, (character) => ESCAPES[character]);
const coordinates = ([longitude, latitude]: Position) =>
  `lat="${latitude.toFixed(6)}" lon="${longitude.toFixed(6)}"`;

export function toGpx({ name, description, segments, waypoints }: GpxDocument): string {
  const points = waypoints.map(
    (point) =>
      `  <wpt ${coordinates(point.position)}>` +
      (point.elevation == null ? "" : `<ele>${point.elevation.toFixed(1)}</ele>`) +
      `<name>${escapeXml(point.name)}</name>` +
      `<sym>${escapeXml(point.symbol)}</sym></wpt>`,
  );
  const tracks = segments.map((segment) =>
    [
      "    <trkseg>",
      ...segment.map(({ position, elevation, time }) => {
        const height = elevation === null ? "" : `<ele>${elevation.toFixed(1)}</ele>`;
        const stamp = time ? `<time>${new Date(time).toISOString()}</time>` : "";
        return `      <trkpt ${coordinates(position)}>${height}${stamp}</trkpt>`;
      }),
      "    </trkseg>",
    ].join("\n"),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TrailSight" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(name)}</name>
    <desc>${escapeXml(`${description} ${CAUTION}`.trim())}</desc>
    <copyright author="OpenStreetMap contributors">
      <license>https://www.openstreetmap.org/copyright</license>
    </copyright>
  </metadata>
${points.length > 0 ? `${points.join("\n")}\n` : ""}  <trk>
    <name>${escapeXml(name)}</name>
${tracks.join("\n")}
  </trk>
</gpx>
`;
}

export function gpxFileName(name: string): string {
  const plain = name.normalize("NFKD").replace(/[^\w\s-]/g, "");
  return `${plain.trim().replace(/\s+/g, "-").toLowerCase() || "trail"}.gpx`;
}

/** Tracks, or routes if there are none, and the points that have a name. Throws a message suitable for showing to the user. */
export function parseGpx(text: string): { name: string; lines: Line[]; points: NamedPoint[] } {
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror") || !document.querySelector("gpx")) {
    throw new Error("That file is not a valid GPX file.");
  }
  const positionOf = (node: Element): Position | null => {
    const [longitude, latitude] = [node.getAttribute("lon"), node.getAttribute("lat")];
    const position: Position = [Number(longitude), Number(latitude)];
    const isValid = longitude && latitude && position.every(Number.isFinite);
    return isValid && Math.abs(position[1]) <= 90 ? position : null;
  };
  const read = (container: string, point: string) =>
    [...document.querySelectorAll(container)]
      .map((element) =>
        [...element.querySelectorAll(point)].flatMap((node): Line => {
          const position = positionOf(node);
          return position ? [position] : [];
        }),
      )
      .filter((line) => line.length > 1);
  const points = [...document.querySelectorAll("wpt")].flatMap((node) => {
    const [position, name] = [positionOf(node), node.querySelector("name")?.textContent?.trim()];
    return position && name ? [{ name: name.slice(0, LONGEST_NAME), position }] : [];
  });
  const tracks = read("trkseg", "trkpt");
  const lines = tracks.length > 0 ? tracks : read("rte", "rtept");
  if (lines.length === 0) throw new Error("That GPX file has no track or route in it.");
  const name = document.querySelector("trk > name, rte > name, metadata > name")?.textContent;
  return { name: name?.trim() || "Imported route", lines, points };
}

/** Every point of the line, with the height of the nearest measured place along it. */
export function withHeights(line: Line, profile: { along: number; elevation: number }[]) {
  let along = 0;
  let next = 0;
  return line.map((position, index) => {
    if (index > 0) along += lineLength([line[index - 1], position]);
    while (next < profile.length - 1 && profile[next + 1].along <= along) next += 1;
    const [before, after] = [profile[next], profile[next + 1]];
    if (!before) return { position, elevation: null };
    const share = after ? (along - before.along) / (after.along - before.along) : 0;
    const rise = after ? after.elevation - before.elevation : 0;
    return { position, elevation: before.elevation + rise * Math.min(Math.max(share, 0), 1) };
  });
}
