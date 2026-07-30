/** Draws NOAA's radar in the colours of the rain forecast, so both read as one picture. */

import type * as maplibregl from "maplibre-gl";

import { VIEWS, rampColor, type Rgba } from "./views";

const SCHEME = "calm-radar";
/** NOAA's own scale: echo strength in dBZ, and its colour. In between it is blended. */
const SCALE: [dbz: number, color: [number, number, number]][] = [
  [10, [0, 236, 236]], [15, [1, 160, 246]], [20, [0, 0, 246]], [25, [0, 255, 0]],
  [30, [0, 200, 0]], [35, [0, 144, 0]], [40, [255, 255, 0]], [45, [231, 192, 0]],
  [50, [255, 144, 0]], [55, [255, 0, 0]], [60, [214, 0, 0]], [65, [192, 0, 0]],
  [70, [255, 0, 255]], [75, [153, 85, 201]],
]; // prettier-ignore
const STEPS = SCALE.slice(1).flatMap(([high, to], i) => {
  const [low, from] = SCALE[i];
  return Array.from({ length: 5 }, (_, step) => ({
    dbz: low + ((high - low) * step) / 5,
    color: from.map((channel, k) => channel + ((to[k] - channel) * step) / 5),
  }));
});
/** Fainter echoes are dust, insects and noise. */
const OPAQUE = 200;

/** Marshall and Palmer's relation between echo and rain, in mm an hour. */
export const rainRate = (dbz: number) => (10 ** (dbz / 10) / 200) ** (1 / 1.6);

const known = new Map<number, Rgba>();
export function calmColor(red: number, green: number, blue: number): Rgba {
  const key = (red << 16) | (green << 8) | blue;
  let color = known.get(key);
  if (!color) {
    const gap = (step: (typeof STEPS)[number]) =>
      (step.color[0] - red) ** 2 + (step.color[1] - green) ** 2 + (step.color[2] - blue) ** 2;
    const nearest = STEPS.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    color = rampColor(VIEWS.rain.ramp, rainRate(nearest.dbz));
    known.set(key, color);
  }
  return color;
}

export const calmTile = (url: string) => `${SCHEME}://${url}`;

/** Lets the map load recoloured tiles. Called once per page. */
export function registerRadarColors(map: typeof maplibregl): void {
  map.addProtocol(SCHEME, async ({ url }, { signal }) => {
    const response = await fetch(url.slice(SCHEME.length + 3), { signal });
    if (!response.ok) throw new Error("The radar did not answer.");
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < OPAQUE) data[i + 3] = 0;
      else data.set(calmColor(data[i], data[i + 1], data[i + 2]), i);
    }
    context.putImageData(image, 0, 0);
    return { data: await createImageBitmap(canvas) };
  });
}
