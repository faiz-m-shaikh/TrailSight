/** The Milky Way as a brightness map of the whole sky, painted from its five outlines. */

import type { StarMap } from "@/data/stars";

const [WIDTH, HEIGHT] = [720, 360];
const BLUR_PIXELS = [7, 5, 4, 3, 2];
/** Light added inside each outline, from the faintest to the brightest. */
const LIGHT = [0.2, 0.2, 0.22, 0.2, 0.18];

export interface MilkyWayMap {
  width: number;
  height: number;
  /** 0 to 1. Columns run along right ascension, rows from declination 90 to -90. */
  values: Float32Array;
}

export function paintMilkyWay({ milkyWay }: StarMap): MilkyWayMap {
  const values = new Float32Array(WIDTH * HEIGHT);
  milkyWay.forEach((rings, level) => {
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
    const context = canvas.getContext("2d")!;
    context.beginPath();
    for (const ring of rings) trace(context, ring);
    context.fill("evenodd");
    const { data } = context.getImageData(0, 0, WIDTH, HEIGHT);
    let layer = Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => data[i * 4 + 3] / 255);
    for (let pass = 0; pass < 3; pass++) layer = blur(layer, BLUR_PIXELS[level]);
    for (let i = 0; i < values.length; i++) values[i] += layer[i] * LIGHT[level];
  });
  return { width: WIDTH, height: HEIGHT, values };
}

/** Outlines cross the edge of the map, and some go all the way around the sky. */
function trace(context: OffscreenCanvasRenderingContext2D, ring: [number, number][]): void {
  const points: [number, number][] = [];
  let turn = 0;
  ring.forEach(([ascension, declination], i) => {
    if (i > 0) {
      const step = ascension - ring[i - 1][0];
      if (step > 180) turn -= 360;
      if (step < -180) turn += 360;
    }
    points.push([((ascension + turn + 360) / 360) * WIDTH, ((90 - declination) / 180) * HEIGHT]);
  });
  const [first, last] = [points[0], points[points.length - 1]];
  // A boundary that does not come back to its start encloses everything down to the pole.
  if (Math.abs(last[0] - first[0]) > WIDTH / 2) {
    points.push([last[0], HEIGHT], [first[0], HEIGHT]);
  }
  for (const shift of [-2, -1, 0, 1]) {
    points.forEach(([x, y], i) =>
      i === 0 ? context.moveTo(x + shift * WIDTH, y) : context.lineTo(x + shift * WIDTH, y),
    );
    context.closePath();
  }
}

/** A box blur in both directions. Wraps around the sky, but not over the poles. */
function blur(source: Float32Array, radius: number): Float32Array<ArrayBuffer> {
  const size = 2 * radius + 1;
  const across = new Float32Array(source.length);
  const result = new Float32Array(source.length);
  for (let row = 0; row < HEIGHT; row++) {
    const at = (column: number) => source[row * WIDTH + ((column + WIDTH) % WIDTH)];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += at(i);
    for (let column = 0; column < WIDTH; column++) {
      across[row * WIDTH + column] = sum / size;
      sum += at(column + radius + 1) - at(column - radius);
    }
  }
  for (let column = 0; column < WIDTH; column++) {
    const at = (row: number) => across[Math.min(Math.max(row, 0), HEIGHT - 1) * WIDTH + column];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += at(i);
    for (let row = 0; row < HEIGHT; row++) {
      result[row * WIDTH + column] = sum / size;
      sum += at(row + radius + 1) - at(row - radius);
    }
  }
  return result;
}
