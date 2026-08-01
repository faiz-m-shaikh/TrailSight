import type { Map as MapLibre } from "maplibre-gl";

import { FACILITY_PATHS } from "@/ui/facilityPaths";

const SIZE = 22;
const GLYPH = 15;
const SCALE = 2;

/** Drawn for this site: a bed, a basket, and a flag for places that someone named. */
const OWN_PATHS = {
  stay: "M1 3h1.600v5H14v4.500h-1.600V11H2.600v1.500H1zM4 5h3.400v2.200H4zM8.200 4.600H12a2 2 0 0 1 2 2v.6H8.200z",
  supplies:
    "M5 1.200 6.400 2 4.900 5h5.200L8.600 2 10 1.200 11.900 5H14v1.600h-.8L12.200 13H2.800L1.800 6.600H1V5h2.100z",
  point: "M3 1h1.600v13H3zM5.400 1.500H13l-2.300 2.800L13 7.200H5.400z",
};
const PATHS: Record<string, string> = { ...FACILITY_PATHS, ...OWN_PATHS };

/** Draws each pictogram as a small dark tile, like the symbols on a trail board. */
export function addFacilityIcons(map: MapLibre): void {
  for (const [kind, path] of Object.entries(PATHS)) {
    const id = `facility-${kind}`;
    if (!map.hasImage(id)) map.addImage(id, drawTile(path), { pixelRatio: SCALE });
  }
}

function drawTile(path: string): ImageData {
  const canvas = new OffscreenCanvas(SIZE * SCALE, SIZE * SCALE);
  const context = canvas.getContext("2d")!;
  context.scale(SCALE, SCALE);
  context.fillStyle = "#ffffff";
  context.beginPath();
  context.roundRect(0, 0, SIZE, SIZE, 5);
  context.fill();
  context.fillStyle = "#26332b";
  context.beginPath();
  context.roundRect(1.5, 1.5, SIZE - 3, SIZE - 3, 3.5);
  context.fill();
  const inset = (SIZE - GLYPH * 0.87) / 2;
  context.translate(inset, inset);
  context.scale(0.87, 0.87);
  context.fillStyle = "#ffffff";
  context.fill(new Path2D(path));
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
