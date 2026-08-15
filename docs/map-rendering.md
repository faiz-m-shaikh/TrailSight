# Map rendering

- **Base map** (`map/style.ts`): our own MapLibre style over OpenFreeMap vector tiles, with relief and contours
  drawn in the browser from elevation tiles.
- **Weather** (`map/fieldRenderer.ts`): a WebGL shader blends two model hours, smooths between grid points and
  colours the result. MapLibre drapes that canvas over the land. `map/clock.ts` drives the timeline and waits for
  data instead of skipping ahead. Clicking reads the same pixels back as a value.
- **Moving weather**: clouds and rain are carried along by the 700 hPa wind between two model hours instead of
  being faded. Where the unmoved field matches better, as with fog in a valley, it stays put. Cloud thickness
  comes from the model's cloud water.
- **Past rain** uses radar tiles. The next pictures load as invisible layers, so playing never flashes.
- **Path network** (`core/network.ts`, `data/paths.ts`): paths from the map tiles, joined into a graph across
  tile borders. Drawn routes use it for the shortest way (A*).
- **Official overlays** (`map/areas.ts`, `map/useAreas.ts`): tribal land is asked for the current view only, with outlines
  as fine as the zoom can show, and again once the view leaves what was loaded.
- **Dark skies** (`map/nightTiles.ts`): tiles coloured in the browser from the light pollution grid, eased between its
  values, so the scale changes gradually. One tile is drawn for each picture on the screen.
- **Preview** (`core/tour.ts`, `map/flyover.ts`): the way of the camera is worked out beforehand. All trails pass at the same
  pace on the screen. `map/horizon.ts` measures the land around the trail and raises the camera wherever a mountain would
  hide the dot. The trail is drawn on the screen (`map/tourLine.ts`), fainter where land is in front of it.
- **Tilt** fades out as the map zooms out (`createTiltLimit` in `map/camera.ts`), so the edge of the world never shows.
