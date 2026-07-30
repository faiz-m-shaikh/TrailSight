/** Draws the light pollution map in the browser, tile by tile, in one gradual scale of colour. */

import type * as maplibre from "maplibre-gl";

import { bortleScale } from "@/core/nightSky";
import { readSky } from "@/data/darkness";

const PROTOCOL = "dark-sky";
export const NIGHT_TILES = `${PROTOCOL}://{z}/{x}/{y}`;
/** The atlas has nothing finer, so closer views stretch these tiles. */
export const NIGHT_TILES_ZOOM = 7;
const SIZE = 192;

/** From a black sky to a city glow. One colour for each Bortle class. */
export const NIGHT_COLORS = [
  "#080c20", "#161c4d", "#2d2f86", "#5a3a9e", "#93419d", "#cb5488", "#ee7c62", "#fab055", "#fff0b3",
]; // prettier-ignore

const channels = NIGHT_COLORS.map((color) =>
  [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16)),
);
const STEPS = 512;
const [DARKEST, BRIGHTEST] = [22, 16.5];
/** Finer steps for dark skies, where a small difference already matters. */
const stepOf = (brightness: number) => {
  const share = Math.min(Math.max((DARKEST - brightness) / (DARKEST - BRIGHTEST), 0), 1);
  return Math.round(Math.sqrt(share) * (STEPS - 1));
};
/** The colours for every brightness, worked out once because each tile needs 65,000 of them. */
const palette = Uint8Array.from({ length: STEPS * 3 }, (_, index) => {
  const brightness = DARKEST - (Math.floor(index / 3) / (STEPS - 1)) ** 2 * (DARKEST - BRIGHTEST);
  const at = Math.min(Math.max(bortleScale(brightness) - 1, 0), channels.length - 1);
  const [from, to] = [channels[Math.floor(at)], channels[Math.ceil(at)]];
  const channel = index % 3;
  return Math.round(from[channel] + (to[channel] - from[channel]) * (at - Math.floor(at)));
});

const latitudeAt = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

let queue: Promise<void> = Promise.resolve();
const turn = () =>
  (queue = queue.then(() => new Promise((resolve) => requestAnimationFrame(() => resolve()))));

async function drawTile(z: number, x: number, y: number): Promise<ImageBitmap> {
  const across = 2 ** z;
  const longitudes = Float64Array.from(
    { length: SIZE },
    (_, column) => ((x + (column + 0.5) / SIZE) / across) * 360 - 180,
  );
  const latitudes = Float64Array.from({ length: SIZE }, (_, row) =>
    latitudeAt((y + (row + 0.5) / SIZE) / across),
  );
  const sky = await readSky(longitudes, latitudes);
  // One tile for each picture on the screen, so that the map stays smooth while they arrive.
  await turn();
  const image = new ImageData(SIZE, SIZE);
  for (let i = 0; i < sky.length; i++) {
    const step = stepOf(sky[i]) * 3;
    image.data[i * 4] = palette[step];
    image.data[i * 4 + 1] = palette[step + 1];
    image.data[i * 4 + 2] = palette[step + 2];
    image.data[i * 4 + 3] = 255;
  }
  return createImageBitmap(image);
}

export function registerNightTiles(library: typeof maplibre): void {
  library.addProtocol(PROTOCOL, async ({ url }) => {
    const [z, x, y] = url
      .slice(PROTOCOL.length + 3)
      .split("/")
      .map(Number);
    return { data: await drawTile(z, x, y) };
  });
}
