"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import mlcontour from "maplibre-contour";
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { boundsOf, formatCoordinates, wrapLongitude, type Line, type Position } from "@/core/geo";
import { loadPlaces, type Match } from "@/data/places";
import type { Trail } from "@/core/trail";
import { TERRAIN_URL } from "@/data/terrain";
import { siteUrl } from "@/data/site";
import { useApp, type CameraMove, usePick } from "@/state/app";
import {
  MAX_PITCH,
  MAX_ZOOM,
  TERRAIN_PITCH,
  createTiltLimit,
  isRaised,
  viewForBounds,
  type CameraView,
} from "./camera";
import { addFacilityIcons } from "./facilityIcons";
import {
  EMPTY,
  NAMED_LAYERS,
  PATH_LAYER,
  TRAIL_HIT,
  WEATHER_BEFORE,
  buildStyle,
  type MapTheme,
} from "./style";
import { EXAGGERATION, Flyover } from "./flyover";
import { NIGHT_TILES, NIGHT_TILES_ZOOM, registerNightTiles } from "./nightTiles";
import { registerRadarColors } from "./radarColors";
import { useAreas } from "./useAreas";
import { panelRoom } from "./panelRoom";
import { Readout } from "./Readout";
import { DRAFT_HIT, RoutePins, addRoutePoint } from "./routePins";
import { useRoute } from "@/state/route";
import { useSettings, type Units } from "@/state/settings";
import { useTour } from "@/state/tour";
import { useWeather } from "./WeatherProvider";
import { WeatherLayer } from "./weatherLayer";

/** Metres, or feet where people count in feet. */
const CONTOUR_STEPS: Record<Units, Record<number, number[]>> = {
  metric: { 11: [100, 500], 13: [50, 250], 14: [20, 100] },
  imperial: { 11: [400, 2000], 13: [200, 1000], 14: [80, 400] },
};
const FEET_PER_METRE = 3.28084;
const CLICK_REACH_PX = 7;
const FACILITY_ORDER = ["trailhead", "water", "parking", "toilets", "shelter", "campsite"];

let contourSource: InstanceType<typeof mlcontour.DemSource> | null = null;

/** Contours are traced in the browser from the elevation tiles. Set up once per page. */
function getContourTiles(units: Units): string {
  contourSource ??= createContourSource();
  return contourSource.contourProtocolUrl({
    thresholds: CONTOUR_STEPS[units],
    multiplier: units === "metric" ? 1 : FEET_PER_METRE,
    contourLayer: "contours",
    elevationKey: "ele",
    levelKey: "level",
  });
}

function createContourSource() {
  const worker = siteUrl("vendor/maplibre/maplibre-gl-worker.mjs");
  registerRadarColors(maplibregl);
  registerNightTiles(maplibregl);
  maplibregl.setWorkerUrl(new URL(worker, location.origin).href);
  const source = new mlcontour.DemSource({ url: TERRAIN_URL, encoding: "terrarium", maxzoom: 13 });
  source.setupMaplibre(maplibregl);
  return source;
}

export default function MapCanvas({ theme }: { theme: MapTheme }) {
  const container = useRef<HTMLDivElement>(null);
  const particles = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const basemap = useApp((state) => state.basemap);
  const units = useSettings((state) => state.units);
  const initial = useRef({ theme, basemap, units });

  useEffect(() => {
    if (!container.current) return;
    const created = new maplibregl.Map({
      container: container.current,
      style: buildStyle({
        ...initial.current,
        contourTiles: getContourTiles(initial.current.units),
        isNight: false,
      }),
      ...toCamera(useApp.getState().camera),
      maxPitch: MAX_PITCH,
      maxZoom: MAX_ZOOM,
      // Credits are shown by MapCredit, next to the link to all sources.
      attributionControl: false,
      // Panels cover part of the map, so arrow keys and gestures stay with whatever has focus.
      cooperativeGestures: false,
      transformCameraUpdate: createTiltLimit(),
    });
    created.on("load", () => setMap(created));
    created.on("style.load", () => addFacilityIcons(created));
    created.on("moveend", () => useApp.getState().reportCamera(readCamera(created)));
    created.on("click", (event) => handleClick(created, event));
    created.on("mousemove", ({ point }) => {
      const target = near(created, point, [TRAIL_HIT, PATH_LAYER, ...NAMED_LAYERS]);
      created.getCanvas().style.cursor = target.length > 0 ? "pointer" : "";
    });
    return () => {
      setMap(null);
      created.remove();
    };
  }, []);

  useBaseStyle(map, theme);
  useTerrain(map);
  // The panel comes first, so making room for it never stops a flight that starts with it.
  usePanelRoom(map);
  useCameraMoves(map);
  useWeatherLayer(map, particles, theme);
  useDarkSky(map);
  useFeatures(map, theme);
  useAreas(map);
  useFlyover(map, overlay);
  useWaterfalls(map, theme);
  useRoutePins(map, theme);

  return (
    // MapLibre's stylesheet sets `position: relative` on its container, hence the wrapper.
    <div className="absolute inset-0" data-testid="map">
      <div ref={container} className="size-full" />
      <canvas ref={particles} className="pointer-events-none absolute inset-0 size-full" />
      <canvas ref={overlay} className="pointer-events-none absolute inset-0 size-full" />
      {map && <Readout map={map} />}
    </div>
  );
}

function useBaseStyle(map: maplibregl.Map | null, theme: MapTheme): void {
  const basemap = useApp((state) => state.basemap);
  const units = useSettings((state) => state.units);
  const isNight = useApp((state) => state.showsDarkSky);
  const look = `${theme}-${basemap}-${units}-${isNight}`;
  const applied = useRef(look);
  useEffect(() => {
    if (!map || applied.current === look) return;
    applied.current = look;
    map.setStyle(
      buildStyle({ theme, basemap, units, isNight, contourTiles: getContourTiles(units) }),
      {
        diff: true,
        // The new style knows nothing about features and weather, so they carry over.
        transformStyle: (previous, next) => {
          if (!previous) return next;
          const kept = [
            "trails",
            "route",
            "gaps",
            "draft",
            "facilities",
            "fires",
            "land",
            "heat",
            "closures",
            "marks",
            "waterfalls",
            "nearby",
            "points",
          ];
          const sources = { ...next.sources };
          for (const id of kept) if (previous.sources[id]) sources[id] = previous.sources[id];
          const weather = previous.layers.filter((layer) => layer.id.startsWith("weather-"));
          for (const { id } of weather) sources[id] = previous.sources[id];
          const before = next.layers.findIndex((layer) => layer.id === "path-case");
          return {
            ...next,
            terrain: previous.terrain,
            sources,
            layers: [...next.layers.slice(0, before), ...weather, ...next.layers.slice(before)],
          };
        },
      },
    );
  }, [map, look, theme, basemap, units, isNight]);
}

function useTerrain(map: maplibregl.Map | null): void {
  const dimension = useApp((state) => state.dimension);
  const isClose = useApp((state) => isRaised(state.camera));
  const isTouring = useTour((state) => state.tour !== null);
  const wasTilted = useRef(false);
  const tilted = dimension === "3d";
  useEffect(() => {
    if (!map) return;
    const raised = tilted && (isClose || isTouring);
    map.setTerrain(raised ? { source: "terrain", exaggeration: EXAGGERATION } : null);
  }, [map, tilted, isClose, isTouring]);
  useEffect(() => {
    if (!map) return;
    // A preview steers the camera itself.
    if (tilted !== wasTilted.current && !useTour.getState().tour) {
      map.easeTo({ pitch: tilted ? TERRAIN_PITCH : 0, bearing: tilted ? map.getBearing() : 0 });
    }
    wasTilted.current = tilted;
  }, [map, tilted]);
}

const UNCOVER_MS = 1500;

/** Flies along the trail that someone wants to see before walking it, and comes back after. */
function useFlyover(
  map: maplibregl.Map | null,
  overlay: React.RefObject<HTMLCanvasElement | null>,
): void {
  const tour = useTour((state) => state.tour);
  useEffect(() => {
    if (!map || !tour || !overlay.current) return;
    const { report, setPilot, touch, uncover } = useTour.getState();
    const flyover = new Flyover(map, overlay.current, tour.line, tour.profile, report, touch);
    let isOver = false;
    void flyover.prepare().then(() => {
      if (isOver) return;
      setPilot({
        play: () => flyover.play(),
        pause: () => flyover.pause(),
        seek: (share) => flyover.seek(share),
        setSpeed: (speed) => flyover.setSpeed(speed),
        turn: flyover.turn,
        straighten: () => flyover.straighten(),
      });
      uncover();
      flyover.play();
    });
    return () => {
      isOver = true;
      setPilot(null);
      flyover.dispose();
      const { before } = useTour.getState();
      if (before) map.jumpTo({ ...toCamera(before.camera), padding: panelRoom() });
      void Promise.race([
        map.once("idle"),
        new Promise((resolve) => setTimeout(resolve, UNCOVER_MS)),
      ]).then(uncover);
    };
  }, [map, tour, overlay]);
}

function useCameraMoves(map: maplibregl.Map | null): void {
  const move = useApp((state) => state.move);
  const handled = useRef<CameraMove | null>(null);
  useEffect(() => {
    if (!map || !move || move === handled.current) return;
    handled.current = move;
    const { clientWidth, clientHeight } = map.getCanvas();
    const { left, bottom } = panelRoom();
    const [width, height] = [clientWidth - left, clientHeight - bottom];
    const target =
      "to" in move
        ? move.to
        : {
            ...viewForBounds(move.fit, { width, height }),
            ...(move.isFlat && { pitch: 0, bearing: 0 }),
          };
    const camera = { ...readCamera(map), ...target };
    // Known before the flight ends, for whoever moves on or starts a preview in the meantime.
    useApp.getState().reportCamera(camera);
    map.flyTo({
      ...toCamera(camera),
      padding: panelRoom(),
      speed: 1.6,
      maxDuration: 3500,
    });
  }, [map, move]);
}

function useWeatherLayer(
  map: maplibregl.Map | null,
  particles: React.RefObject<HTMLCanvasElement | null>,
  theme: MapTheme,
): void {
  const { clock, content, setShownSource } = useWeather();
  const layer = useRef<WeatherLayer | null>(null);

  useEffect(() => {
    if (!map || !particles.current) return;
    const created = new WeatherLayer(map, particles.current);
    layer.current = created;
    clock.waitFor((time) => created.isReady(time));
    const follow = () => {
      created.setTime(clock.getState().time);
      setShownSource(created.source);
    };
    follow();
    const unsubscribe = clock.subscribe(follow);
    map.on("moveend", follow);
    return () => {
      unsubscribe();
      map.off("moveend", follow);
      clock.waitFor(null);
      created.dispose();
      layer.current = null;
    };
  }, [map, particles, clock, setShownSource]);

  useEffect(() => {
    layer.current?.setContent(content);
    setShownSource(layer.current?.source ?? null);
  }, [map, content, setShownSource]);

  useEffect(() => {
    layer.current?.restore();
  }, [theme]);
}

/** Kept across changes of style like all layers whose name begins with "weather-". */
const DARK_SKY = "weather-dark-sky";

function useDarkSky(map: maplibregl.Map | null): void {
  const isShown = useApp((state) => state.showsDarkSky);
  useEffect(() => {
    if (!map || !isShown) return;
    map.addSource(DARK_SKY, {
      type: "raster",
      tiles: [NIGHT_TILES],
      tileSize: 256,
      maxzoom: NIGHT_TILES_ZOOM,
    });
    map.addLayer(
      {
        id: DARK_SKY,
        type: "raster",
        source: DARK_SKY,
        paint: {
          "raster-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.82, 12, 0.6],
          "raster-fade-duration": 200,
        },
      },
      WEATHER_BEFORE,
    );
    return () => {
      if (map.getLayer(DARK_SKY)) map.removeLayer(DARK_SKY);
      if (map.getSource(DARK_SKY)) map.removeSource(DARK_SKY);
    };
  }, [map, isShown]);
}

/** The mapped parts of a route, cut where it crosses open country. */
function withoutGaps({ lines: all, gaps = [] }: Trail): Line[] {
  if (gaps.length === 0) return all;
  const starts = new Set(gaps.map(([from, to]) => `${from}|${to}`));
  return all.flatMap((line) => {
    const parts: Line[] = [[line[0]]];
    for (let i = 1; i < line.length; i++) {
      if (starts.has(`${line[i - 1]}|${line[i]}`)) parts.push([line[i]]);
      else parts.at(-1)!.push(line[i]);
    }
    return parts.filter((part) => part.length > 1);
  });
}

const lines = (parts: Line[], properties = {}): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "MultiLineString", coordinates: parts },
});

function useFeatures(map: maplibregl.Map | null, theme: MapTheme): void {
  const { trails, trail, facilities, nearby, place, cursor, trailhead } = usePick(
    "trails",
    "trail",
    "facilities",
    "nearby",
    "place",
    "cursor",
    "trailhead",
  );
  useEffect(() => {
    if (!map) return;
    const set = (id: string, features: GeoJSON.Feature[]) =>
      (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData({ ...EMPTY, features });
    const mark = (at: { latitude: number; longitude: number }, color: string): GeoJSON.Feature => ({
      type: "Feature",
      properties: { color },
      geometry: { type: "Point", coordinates: [at.longitude, at.latitude] },
    });

    set(
      "trails",
      trails.filter((t) => t.id !== trail?.id).map((t) => lines(t.lines, { id: t.id })),
    );
    set("route", trail ? [lines(withoutGaps(trail))] : []);
    set("gaps", trail?.gaps?.length ? [lines(trail.gaps)] : []);
    set(
      "facilities",
      facilities.map(({ kind, position }) => ({
        type: "Feature",
        properties: { kind, order: (FACILITY_ORDER.indexOf(kind) + 100) % 100 },
        geometry: { type: "Point", coordinates: position },
      })),
    );
    const spot = (name: string, icon: string, coordinates: Position): GeoJSON.Feature => ({
      type: "Feature",
      properties: { name, icon: `facility-${icon}` },
      geometry: { type: "Point", coordinates },
    });
    set(
      "nearby",
      nearby.map(({ name, group, position }) => spot(name, group, position)),
    );
    set(
      "points",
      (trail?.points ?? []).map(({ name, position }) => spot(name, "point", position)),
    );
    set("marks", [
      ...(place && !trail ? [mark(place, "#38c6dc")] : []),
      ...(trailhead ? [mark(trailhead, "#ffffff")] : []),
      ...(cursor ? [mark(cursor, "#38c6dc")] : []),
    ]);
  }, [map, theme, trails, trail, facilities, nearby, place, cursor, trailhead]);
}

/** The map tiles leave out waterfalls, so they come from the place index that search uses. */
function useWaterfalls(map: maplibregl.Map | null, theme: MapTheme): void {
  const isClose = useApp((state) => state.camera.zoom > 8);
  const [falls, setFalls] = useState<Match[]>([]);
  useEffect(() => {
    if (!isClose || falls.length > 0) return;
    loadPlaces()
      .then((places) => setFalls(places.filter(({ kind }) => kind === "waterfall")))
      // The rest of the map works without them.
      .catch(() => {});
  }, [isClose, falls.length]);
  useEffect(() => {
    const source = map?.getSource("waterfalls") as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      ...EMPTY,
      features: falls.map(({ name, fame, longitude, latitude }) => ({
        type: "Feature",
        properties: { name, fame },
        geometry: { type: "Point", coordinates: [longitude, latitude] },
      })),
    });
  }, [map, falls, theme]);
}

/** Keeps the middle of the view in the part of the map that the panel leaves free. */
function usePanelRoom(map: maplibregl.Map | null): void {
  const sheet = useApp((state) => state.sheet);
  useEffect(() => {
    if (!map) return;
    const update = () => {
      const [room, now] = [panelRoom(), map.getPadding()];
      if (room.left === now.left && room.bottom === now.bottom) return;
      map.easeTo({ padding: room, duration: 450 });
    };
    update();
    addEventListener("resize", update);
    return () => removeEventListener("resize", update);
  }, [map, sheet]);
}

function useRoutePins(map: maplibregl.Map | null, theme: MapTheme): void {
  const basemap = useApp((state) => state.basemap);
  const pins = useRef<RoutePins | null>(null);
  useEffect(() => {
    if (!map) return;
    pins.current = new RoutePins(map);
    return () => pins.current?.dispose();
  }, [map]);
  useEffect(() => pins.current?.update(), [theme, basemap]);
}

const toCamera = ({ latitude, longitude, zoom, bearing, pitch }: CameraView) => ({
  center: [longitude, latitude] as [number, number],
  zoom,
  bearing,
  pitch,
});

function readCamera(map: maplibregl.Map): CameraView {
  const center = map.getCenter().wrap();
  return {
    latitude: center.lat,
    longitude: center.lng,
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  };
}

function near(map: maplibregl.Map, { x, y }: maplibregl.Point, layers: string[]) {
  const reach = CLICK_REACH_PX;
  return map.queryRenderedFeatures(
    [
      [x - reach, y - reach],
      [x + reach, y + reach],
    ],
    { layers: layers.filter((id) => map.getLayer(id)) },
  );
}

function handleClick(map: maplibregl.Map, event: maplibregl.MapMouseEvent): void {
  const { trails, openTrail, openPlace, moveCamera, weather, showsDarkSky, setProbe } =
    useApp.getState();
  if (useTour.getState().tour) return;
  const spot = { latitude: event.lngLat.lat, longitude: wrapLongitude(event.lngLat.lng) };
  const route = useRoute.getState();
  if (route.drawing) {
    const [leg] = near(map, event.point, [DRAFT_HIT]);
    addRoutePoint(map, event.lngLat, leg && Number(leg.properties.index) + 1);
    return;
  }
  // With weather on, a click asks "how much here?" rather than opening a place.
  if (weather || showsDarkSky) {
    setProbe(spot);
    return;
  }
  const [line] = near(map, event.point, [TRAIL_HIT]);
  const known = line && trails.find((trail) => trail.id === line.properties.id);
  if (known) {
    openTrail(known);
    moveCamera({ fit: boundsOf(known.lines) });
    return;
  }
  const [named] = near(map, event.point, NAMED_LAYERS);
  const [path] = near(map, event.point, [PATH_LAYER]);
  const name = named?.properties["name:en"] ?? named?.properties.name;
  if (named?.geometry.type === "Point" && name) {
    const [longitude, latitude] = named.geometry.coordinates;
    const kind = ({ peak: "mountain", waterfall: "waterfall" } as const)[named.layer.id] ?? "point";
    openPlace({ name, region: "", kind, latitude, longitude }, { fly: false });
    return;
  }
  // The base map does not say which trail a path belongs to. Opening the spot as a trail makes
  // the panel look up the nearest named one.
  openPlace(
    { name: formatCoordinates(spot), region: "", kind: path ? "trail" : "point", ...spot },
    { fly: false },
  );
}
