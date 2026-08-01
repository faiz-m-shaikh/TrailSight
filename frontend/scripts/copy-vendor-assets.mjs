// MapLibre's worker is loaded by URL at run time, so it is served as a static file instead of
// going through the bundler.
import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const vendor = `${root}public/vendor`;

await rm(vendor, { recursive: true, force: true });
await mkdir(`${vendor}/maplibre`, { recursive: true });

const maplibre = `${root}node_modules/maplibre-gl/dist`;
for (const file of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) {
  await cp(`${maplibre}/${file}`, `${vendor}/maplibre/${file}`);
}
