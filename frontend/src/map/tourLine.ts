/**
 * The trail while a preview runs. Drawn on the screen rather than on the land, where it would smear
 * down every cliff, and shining through faintly wherever a mountain stands in front of it.
 */

import type { Map as MapLibre } from "maplibre-gl";

import { METERS_PER_DEGREE, lineLength, resample, type Line, type Position } from "@/core/geo";
import { metresPerPixel } from "@/core/tour";

const [SPACING_M, FEWEST, MOST] = [14, 80, 700];
const [EDGE_PX, WIDTH_PX, THROUGH] = [9, 5.5, 0.38];
const [EDGE, WALKED, AHEAD] = ["#0b121b", "#ffffff", "#38c6dc"];
/** Off the screen by more than this, nothing needs drawing. */
const MARGIN_PX = 200;
/** Lines of sight that are checked for each picture. All of them take a few pictures. */
const CHECKS = 70;
const STEPS = 14;
/** Metres that land may rise above a line of sight before it counts as in front. */
const TOLERANCE_M = 9;
/** MapLibre's camera stands this many screen heights from the point it looks at. */
const DISTANCE_SCREENS = 1.5;
const RADIANS = Math.PI / 180;

export interface TourView {
  center: Position;
  /** Of the centre, as raised on the map. */
  elevation: number;
  bearing: number;
  pitch: number;
  zoom: number;
}

export class TourLine {
  private readonly points: Position[];
  private readonly isHidden: Uint8Array;
  private next = 0;

  constructor(
    private readonly map: MapLibre,
    private readonly canvas: HTMLCanvasElement,
    line: Line,
  ) {
    const count = Math.min(Math.max(Math.round(lineLength(line) / SPACING_M), FEWEST), MOST);
    this.points = resample(line, count).map(({ position }) => position);
    this.isHidden = new Uint8Array(count);
  }

  draw(share: number, dot: Position, view: TourView): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const context = this.fitCanvas(width, height);
    const camera = cameraOf(view, height);
    this.lookAgain(camera);

    const turn = Math.floor(share * (this.points.length - 1));
    const spots = this.points.map((point) => this.toScreen(point, camera, width, height));
    const here = this.toScreen(dot, camera, width, height);
    const isHiddenHere = this.isHidden[turn];
    const parts = [
      { color: AHEAD, spots: [here, ...spots.slice(turn + 1)], hidden: [isHiddenHere, ...this.isHidden.subarray(turn + 1)] },
      { color: WALKED, spots: [...spots.slice(0, turn + 1), here], hidden: [...this.isHidden.subarray(0, turn + 1), isHiddenHere] },
    ]; // prettier-ignore
    context.lineJoin = "round";
    context.lineCap = "round";
    for (const wanted of [1, 0]) {
      context.globalAlpha = wanted ? THROUGH : 1;
      for (const [line, isEdge] of parts.flatMap((part) => [[part, true], [part, false]] as const)) {
        context.lineWidth = isEdge ? EDGE_PX : WIDTH_PX;
        context.strokeStyle = isEdge ? EDGE : line.color;
        // A dark edge would only make the hidden part heavier.
        if (isEdge && wanted) continue;
        context.beginPath();
        for (let i = 1; i < line.spots.length; i++) {
          const [from, to] = [line.spots[i - 1], line.spots[i]];
          if (!from || !to || line.hidden[i] !== wanted) continue;
          if (i === 1 || !line.spots[i - 2] || line.hidden[i - 1] !== wanted) context.moveTo(from.x, from.y); // prettier-ignore
          context.lineTo(to.x, to.y);
        }
        context.stroke();
      }
    } // prettier-ignore
    if (here) drawDot(context, here);
  }

  clear(): void {
    this.canvas.getContext("2d")!.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private fitCanvas(width: number, height: number): CanvasRenderingContext2D {
    const density = Math.min(devicePixelRatio, 2);
    const [wide, high] = [Math.round(width * density), Math.round(height * density)];
    if (this.canvas.width !== wide) this.canvas.width = wide;
    if (this.canvas.height !== high) this.canvas.height = high;
    const context = this.canvas.getContext("2d")!;
    context.setTransform(density, 0, 0, density, 0, 0);
    context.clearRect(0, 0, width, height);
    return context;
  }

  private toScreen(point: Position, camera: TourCamera, width: number, height: number) {
    // Whatever lies behind the camera would come out upside down.
    if (!camera.isBefore(point)) return null;
    const { x, y } = this.map.project(point);
    const isNear =
      x > -MARGIN_PX && x < width + MARGIN_PX && y > -MARGIN_PX && y < height + MARGIN_PX;
    return isNear ? { x, y } : null;
  }

  /** Checks the next few points for land that stands between them and the camera. */
  private lookAgain({ position, altitude }: TourCamera): void {
    const heightAt = (at: Position) => this.map.queryTerrainElevation(at) ?? -Infinity;
    for (let n = 0; n < Math.min(CHECKS, this.points.length); n++) {
      const index = this.next;
      this.next = (this.next + 1) % this.points.length;
      const point = this.points[index];
      const ground = heightAt(point);
      let isHidden = false;
      for (let step = 1; step < STEPS && !isHidden && Number.isFinite(ground); step++) {
        // Closer together near the trail, where a ridge is most likely in the way.
        const t = (step / STEPS) ** 2;
        const sight = ground + (altitude - ground) * t;
        const land = heightAt([
          point[0] + (position[0] - point[0]) * t,
          point[1] + (position[1] - point[1]) * t,
        ]);
        isHidden = land > sight + TOLERANCE_M;
      }
      this.isHidden[index] = Number(isHidden);
    }
  }
}

/** Where someone is. Shown in full even behind a mountain, so that it never gets lost. */
function drawDot(context: CanvasRenderingContext2D, { x, y }: { x: number; y: number }): void {
  context.globalAlpha = 1;
  for (const [radius, color] of [[13, EDGE], [11, WALKED], [7, AHEAD]] as const) {
    context.beginPath();
    context.arc(x, y, radius, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
  } // prettier-ignore
}

interface TourCamera {
  position: Position;
  altitude: number;
  isBefore: (point: Position) => boolean;
}

function cameraOf(
  { center, elevation, bearing, pitch, zoom }: TourView,
  height: number,
): TourCamera {
  const away = height * DISTANCE_SCREENS * metresPerPixel(zoom, center[1]);
  const [east, north] = [Math.sin(bearing * RADIANS), Math.cos(bearing * RADIANS)];
  const [perLongitude, perLatitude] = [METERS_PER_DEGREE * Math.cos(center[1] * RADIANS), METERS_PER_DEGREE]; // prettier-ignore
  const flat = Math.sin(pitch * RADIANS);
  return {
    position: [
      center[0] - (east * away * flat) / perLongitude,
      center[1] - (north * away * flat) / perLatitude,
    ],
    altitude: elevation + away * Math.cos(pitch * RADIANS),
    isBefore: ([longitude, latitude]) => {
      const ahead =
        (longitude - center[0]) * perLongitude * east +
        (latitude - center[1]) * perLatitude * north;
      return away + ahead * flat > away * 0.3;
    },
  };
}
