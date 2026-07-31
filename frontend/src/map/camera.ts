/**
 * One camera model for both rendering engines.
 *
 * MapLibre describes a camera by zoom, CesiumJS by its distance from the point it looks at.
 * Both see the same ground when a pixel at the centre covers the same number of metres.
 */

import { MAX_MERCATOR_LATITUDE, mercatorY, type Bounds } from "@/core/geo";

export interface CameraView {
  latitude: number;
  longitude: number;
  zoom: number;
  /** Degrees clockwise from north. */
  bearing: number;
  /** Degrees from straight down: 0 looks down, 90 looks at the horizon. */
  pitch: number;
}

const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const TILE_SIZE = 512;
const MIN_COSINE = 0.05;

export const MIN_ZOOM = 0;
export const MAX_ZOOM = 18;
export const TERRAIN_PITCH = 60;
export const MAX_PITCH = 80;

/** Land is only raised from this close. A tilted world would show its edges, and nothing of use. */
export const [TILT_FROM_ZOOM, FULL_TILT_ZOOM] = [7, 9.5];
/** Closer to the poles the map stretches everything, heights included. */
const TERRAIN_LATITUDE = 78;

export const isRaised = ({ zoom, latitude }: Pick<CameraView, "zoom" | "latitude">) =>
  zoom >= TILT_FROM_ZOOM && Math.abs(latitude) < TERRAIN_LATITUDE;

/**
 * Lays the map flat as it zooms out, and brings the tilt back when it returns. For the hook of
 * MapLibre that sees every change of the camera.
 */
export function createTiltLimit(): (camera: { zoom: number; pitch: number }) => { pitch: number } {
  let [wanted, asked, given] = [0, 0, 0];
  return ({ zoom, pitch }) => {
    // The map repeats what it asked for or was given before. Anything else is a new wish.
    const isKnown = [asked, given].some((known) => Math.abs(pitch - known) < 0.01);
    if (!isKnown) wanted = pitch;
    asked = pitch;
    const share = (zoom - TILT_FROM_ZOOM) / (FULL_TILT_ZOOM - TILT_FROM_ZOOM);
    given = Math.min(wanted, Math.min(Math.max(share, 0), 1) * MAX_PITCH);
    return { pitch: given };
  };
}

function metersPerPixel(zoom: number, latitude: number): number {
  const cosine = Math.max(Math.cos((latitude * Math.PI) / 180), MIN_COSINE);
  return (EARTH_CIRCUMFERENCE_M * cosine) / (TILE_SIZE * 2 ** zoom);
}

/** Distance from the camera to the point it looks at, in metres. */
export function rangeFromZoom(
  zoom: number,
  latitude: number,
  viewportHeight: number,
  verticalFov: number,
): number {
  return (metersPerPixel(zoom, latitude) * viewportHeight) / (2 * Math.tan(verticalFov / 2));
}

export function zoomFromRange(
  range: number,
  latitude: number,
  viewportHeight: number,
  verticalFov: number,
): number {
  const resolution = (range * 2 * Math.tan(verticalFov / 2)) / viewportHeight;
  const zoom = Math.log2(metersPerPixel(0, latitude) / resolution);
  return Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);
}

/** Centre and zoom that fit `bounds` in a viewport, leaving `padding` pixels on each side. */
export function viewForBounds(
  bounds: Bounds,
  viewport: { width: number; height: number },
  padding = 80,
): Pick<CameraView, "latitude" | "longitude" | "zoom"> {
  const north = mercatorY(Math.min(bounds.north, MAX_MERCATOR_LATITUDE));
  const south = mercatorY(Math.max(bounds.south, -MAX_MERCATOR_LATITUDE));
  const spanX = Math.max((bounds.east - bounds.west) / 360, 1e-6);
  const spanY = Math.max((north - south) / (2 * Math.PI), 1e-6);
  const fit = (pixels: number, span: number) =>
    Math.log2(Math.max(pixels - 2 * padding, 100) / (TILE_SIZE * span));
  return {
    latitude: (bounds.north + bounds.south) / 2,
    longitude: (bounds.east + bounds.west) / 2,
    zoom: Math.min(fit(viewport.width, spanX), fit(viewport.height, spanY), 15),
  };
}
