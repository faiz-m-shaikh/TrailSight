/**
 * The TrailSight map: a quiet topographic style where trails are the strongest thing on it.
 *
 * Vector data is OpenStreetMap through OpenFreeMap, relief is drawn from Terrain Tiles.
 */

import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

import { PHOTO_SOURCES } from "@/data/imagery";
import type { FacilityKind } from "@/data/overpass";
import { TERRAIN_URL } from "@/data/terrain";
import type { Basemap } from "@/state/app";
import type { Units } from "@/state/settings";

export type MapTheme = "light" | "dark";

/** Weather is inserted below this layer, so names and trails stay readable on top. */
export const WEATHER_BEFORE = "path-case";
export const TRAIL_HIT = "trails-hit";
export const NAMED_LAYERS = [
  "waterfall", "sight", "peak", "park-name", "water-name", "place-name",
]; // prettier-ignore
export const PATH_LAYER = "path";
/** From here on, areas of land are large enough to tell apart, and few enough to load. */
export const LAND_ZOOM = 8;
export const HEAT_ZOOM = 6;
/** The closest view in which the weather map still says something. */
export const WEATHER_ZOOM = 9;

const photoId = (id: string) => `photo-${id}`;
const SATELLITE_LAYERS = [
  "world",
  "mosaic",
  "mosaic-relief",
  ...PHOTO_SOURCES.map(({ id }) => photoId(id)),
];
const DRAWN_LAYERS = ["landcover", "park", "park-edge", "water", "waterway", "relief", "building"];

const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];
const ITALIC = ["Noto Sans Italic"];

/** NASA's picture of the whole Earth, for views too wide for the sharper mosaic. */
const WORLD_TILES = {
  url: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg",
  maxZoom: 8,
};
/** The 2024 edition. Only for non-commercial sites, but older ones show clouds over the Himalaya. */
export const MOSAIC_TILES = {
  url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg",
  maxZoom: 14,
};
const MOSAIC_FROM_ZOOM = 7;
/** Shows for a moment where the pictures from space are still loading. */
const DEEP_SEA = "#04102e";

interface Palette {
  land: string;
  wood: string;
  grass: string;
  rock: string;
  ice: string;
  park: string;
  water: string;
  waterLine: string;
  road: string;
  roadEdge: string;
  building: string;
  contour: string;
  border: string;
  path: string;
  pathCase: string;
  ink: string;
  soft: string;
  waterInk: string;
  parkInk: string;
  pathInk: string;
  /** Names of tribal land, fires and closures. */
  areaInk: string;
  halo: string;
  shade: string;
  light: string;
}

const LIGHT: Palette = {
  land: "#f4f2ea",
  wood: "#d3dfc0",
  grass: "#e4e9d0",
  rock: "#e4e0d6",
  ice: "#fbfdfe",
  park: "#c3d8ab",
  water: "#a9cfe0",
  waterLine: "#7fb4cd",
  road: "#ffffff",
  roadEdge: "#cdc8ba",
  building: "#ddd8ca",
  contour: "#a88659",
  border: "#8f887a",
  path: "#7a4a21",
  pathCase: "#fffdf6",
  ink: "#20291f",
  soft: "#5c6457",
  waterInk: "#2b6a88",
  parkInk: "#3d6b2f",
  pathInk: "#7a4a21",
  areaInk: "#a02831",
  halo: "#fbfaf4",
  shade: "#4d4a3c",
  light: "#ffffff",
};

const DARK: Palette = {
  land: "#111b26",
  wood: "#132530",
  grass: "#15242e",
  rock: "#1b2733",
  ice: "#33475a",
  park: "#16303a",
  water: "#0a2536",
  waterLine: "#1b4a63",
  road: "#334354",
  roadEdge: "#0b121b",
  building: "#1f2c39",
  contour: "#5a6f82",
  border: "#516374",
  path: "#d8b27a",
  pathCase: "#0a1018",
  ink: "#edf2f6",
  soft: "#93a4b3",
  waterInk: "#6fb4d2",
  parkInk: "#7fbda8",
  pathInk: "#e6cba0",
  areaInk: "#ff9c9c",
  halo: "#0b121b",
  shade: "#000000",
  light: "#5f7488",
};

/** Lettering that stays legible on photographs. */
const ON_PHOTO = {
  ink: "#ffffff",
  soft: "#eef1ec",
  waterInk: "#cfeaf6",
  parkInk: "#d6efcc",
  pathInk: "#ffffff",
  areaInk: "#ffc2c2",
  halo: "#0b121b",
};

export interface StyleOptions {
  theme: MapTheme;
  basemap: Basemap;
  units: Units;
  contourTiles: string;
  /** Whether light pollution covers the land, which makes any map as dark as the night. */
  isNight: boolean;
}

export function buildStyle({
  theme,
  basemap,
  units,
  contourTiles,
  isNight,
}: StyleOptions): StyleSpecification {
  const colors = theme === "dark" ? DARK : LIGHT;
  const text = basemap === "satellite" || isNight ? { ...colors, ...ON_PHOTO } : colors;
  const terrain = {
    type: "raster-dem" as const,
    tiles: [TERRAIN_URL],
    encoding: "terrarium" as const,
    tileSize: 256,
    maxzoom: 14,
  };
  const hidden = basemap === "satellite" ? DRAWN_LAYERS : SATELLITE_LAYERS;
  const layers = [
    ...groundLayers(basemap === "satellite" ? { ...colors, land: DEEP_SEA } : colors),
    ...reliefLayers(colors, text, basemap),
    ...roadLayers(colors, basemap),
    ...landLayers(basemap),
    ...pathLayers(text, basemap),
    ...trailLayers(),
    ...labelLayers(text, units),
    ...areaNames(text),
    ...markerLayers(text),
  ];
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      osm: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
      relief: terrain,
      // Sharing one source between relief and 3D terrain would lower the quality of both.
      terrain,
      contours: { type: "vector", tiles: [contourTiles], maxzoom: 15 },
      world: {
        type: "raster",
        tiles: [WORLD_TILES.url],
        tileSize: 256,
        maxzoom: WORLD_TILES.maxZoom,
      },
      mosaic: {
        type: "raster",
        tiles: [MOSAIC_TILES.url],
        tileSize: 256,
        minzoom: MOSAIC_FROM_ZOOM,
        maxzoom: MOSAIC_TILES.maxZoom,
      },
      ...photoSources(),
      trails: { type: "geojson", data: EMPTY },
      route: { type: "geojson", data: EMPTY },
      gaps: { type: "geojson", data: EMPTY },
      draft: { type: "geojson", data: EMPTY },
      facilities: { type: "geojson", data: EMPTY },
      fires: { type: "geojson", data: EMPTY },
      land: { type: "geojson", data: EMPTY },
      heat: { type: "geojson", data: EMPTY },
      closures: { type: "geojson", data: EMPTY },
      waterfalls: { type: "geojson", data: EMPTY },
      nearby: { type: "geojson", data: EMPTY },
      points: { type: "geojson", data: EMPTY },
      marks: { type: "geojson", data: EMPTY },
    },
    sky: {
      "sky-color": theme === "dark" ? "#0b121b" : "#a8cbe0",
      "horizon-color": theme === "dark" ? "#223140" : "#eef4f2",
      "fog-color": theme === "dark" ? "#16212d" : "#e8efec",
      "sky-horizon-blend": 0.7,
      "horizon-fog-blend": 0.6,
      "fog-ground-blend": 0.9,
    },
    layers: layers.map((layer) =>
      hidden.includes(layer.id)
        ? ({ ...layer, layout: { ...layer.layout, visibility: "none" } } as LayerSpecification)
        : layer,
    ),
  };
}

const photoSources = (): StyleSpecification["sources"] =>
  Object.fromEntries(
    PHOTO_SOURCES.map(({ id, url, minZoom, maxZoom, bounds: b }) => [
      photoId(id),
      {
        type: "raster",
        tiles: [url],
        tileSize: 256,
        minzoom: minZoom,
        maxzoom: maxZoom,
        bounds: [b.west, b.south, b.east, b.north],
      },
    ]),
  );

export const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const osm = (layer: string) => ({ source: "osm", "source-layer": layer });
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];
const byZoom = (...stops: number[]): ExpressionSpecification => [
  "interpolate",
  ["exponential", 1.5],
  ["zoom"],
  ...stops,
];

const isRiver = (river: number, stream: number): ExpressionSpecification => [
  "match",
  ["get", "class"],
  ["river", "canal"],
  river,
  stream,
];

function groundLayers(c: Palette): LayerSpecification[] {
  return [
    { id: "land", type: "background", paint: { "background-color": c.land } },
    { id: "world", type: "raster", source: "world", paint: { "raster-fade-duration": 150 } },
    {
      id: "mosaic",
      type: "raster",
      source: "mosaic",
      minzoom: MOSAIC_FROM_ZOOM,
      paint: {
        "raster-fade-duration": 150,
        "raster-opacity": ["interpolate", ["linear"], ["zoom"], MOSAIC_FROM_ZOOM, 0, 9, 1],
        // Its snow is burnt out, so the whole is toned down a little.
        "raster-saturation": -0.12,
        "raster-brightness-max": 0.9,
        "raster-contrast": -0.08,
      },
    },
    // Snowfields come out plain white in the mosaic. Shading brings their shape back.
    {
      id: "mosaic-relief",
      type: "hillshade",
      source: "relief",
      minzoom: MOSAIC_FROM_ZOOM,
      paint: {
        "hillshade-method": "igor",
        "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 8, 0.25, 12, 0.5],
        "hillshade-shadow-color": "#1c2c44",
        "hillshade-highlight-color": "rgba(255, 255, 255, 0)",
      },
    },
    // The first source is preferred, so it goes on top.
    ...PHOTO_SOURCES.toReversed().map(({ id, minZoom }): LayerSpecification => ({
      id: photoId(id),
      type: "raster",
      source: photoId(id),
      minzoom: minZoom,
      paint: { "raster-fade-duration": 150 },
    })),
    {
      id: "landcover",
      type: "fill",
      ...osm("landcover"),
      paint: {
        "fill-antialias": false,
        "fill-color": [
          "match",
          ["get", "class"],
          "wood",
          c.wood,
          ["grass", "farmland", "wetland"],
          c.grass,
          "rock",
          c.rock,
          "ice",
          c.ice,
          c.land,
        ],
      },
    },
    {
      id: "park",
      type: "fill",
      ...osm("park"),
      paint: { "fill-color": c.park, "fill-opacity": 0.32 },
    },
    {
      id: "relief",
      type: "hillshade",
      source: "relief",
      paint: {
        "hillshade-method": "igor",
        "hillshade-exaggeration": 0.55,
        "hillshade-shadow-color": c.shade,
        "hillshade-highlight-color": c.light,
      },
    },
    {
      id: "waterway",
      type: "line",
      ...osm("waterway"),
      minzoom: 8,
      filter: ["!=", ["get", "brunnel"], "tunnel"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.waterLine,
        "line-width": byZoom(
          8,
          isRiver(0.8, 0) as never,
          11,
          isRiver(1.8, 0.6) as never,
          16,
          isRiver(6, 2.6) as never,
        ),
        // Streams that dry up in summer cannot be counted on for water.
        "line-opacity": ["case", ["==", ["get", "intermittent"], 1], 0.5, 1],
      },
    },
    { id: "water", type: "fill", ...osm("water"), paint: { "fill-color": c.water } },
    {
      id: "building",
      type: "fill",
      ...osm("building"),
      minzoom: 14,
      paint: { "fill-color": c.building },
    },
  ];
}

function reliefLayers(c: Palette, text: Palette, basemap: Basemap): LayerSpecification[] {
  const photo = basemap === "satellite";
  const contours = { source: "contours", "source-layer": "contours" };
  const major: ExpressionSpecification = ["==", ["get", "level"], 1];
  return [
    {
      id: "contour",
      type: "line",
      ...contours,
      minzoom: 11,
      paint: {
        "line-color": photo ? "#ffffff" : c.contour,
        "line-opacity": ["case", major, photo ? 0.4 : 0.6, photo ? 0.18 : 0.32],
        "line-width": ["case", major, 1, 0.6],
      },
    },
    {
      id: "contour-height",
      type: "symbol",
      ...contours,
      minzoom: 12,
      filter: major,
      layout: {
        "symbol-placement": "line",
        "text-field": ["concat", ["get", "ele"], ""],
        "text-font": REGULAR,
        "text-size": 9.5,
      },
      paint: {
        "text-color": photo ? "#ffffff" : c.contour,
        "text-halo-color": text.halo,
        "text-halo-width": 1.2,
      },
    },
    {
      id: "park-edge",
      type: "line",
      ...osm("park"),
      minzoom: 8,
      paint: { "line-color": c.parkInk, "line-opacity": 0.35, "line-width": 1.2 },
    },
  ];
}

function roadLayers(c: Palette, basemap: Basemap): LayerSpecification[] {
  const opacity = basemap === "satellite" ? 0.55 : 1;
  const roads: ExpressionSpecification = [
    "match",
    ["get", "class"],
    ["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service"],
    true,
    false,
  ];
  // Large roads are wider at every zoom.
  const width = (extra: number): ExpressionSpecification => {
    const at = (small: number, large: number): ExpressionSpecification => [
      "match",
      ["get", "class"],
      ["motorway", "trunk", "primary"],
      large + extra,
      small + extra,
    ];
    return byZoom(6, at(0, 0.6) as never, 11, at(0.6, 1.8) as never, 16, at(5, 9) as never);
  };
  return [
    {
      id: "road-edge",
      type: "line",
      ...osm("transportation"),
      minzoom: 9,
      filter: roads,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": c.roadEdge, "line-opacity": opacity, "line-width": width(1.4) },
    },
    {
      id: "road",
      type: "line",
      ...osm("transportation"),
      minzoom: 6,
      filter: roads,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": c.road, "line-opacity": opacity, "line-width": width(0) },
    },
    {
      id: "border",
      type: "line",
      ...osm("boundary"),
      filter: ["<=", ["coalesce", ["get", "admin_level"], 99], 4],
      paint: { "line-color": c.border, "line-width": 0.9, "line-dasharray": [5, 3] },
    },
  ];
}

/** Every footpath in OpenStreetMap, whether or not a search has found it. */
function pathLayers(c: Palette, basemap: Basemap): LayerSpecification[] {
  const paths = {
    ...osm("transportation"),
    minzoom: 11,
    filter: ["==", ["get", "class"], "path"] as ExpressionSpecification,
  };
  const photo = basemap === "satellite";
  const bridges = {
    ...osm("transportation"),
    minzoom: 13,
    filter: [
      "all",
      ["==", ["get", "brunnel"], "bridge"],
      ["match", ["get", "class"], ["path", "track"], true, false],
    ] as ExpressionSpecification,
  };
  return [
    {
      id: "path-case",
      type: "line",
      ...paths,
      paint: {
        "line-color": photo ? "#0b121b" : c.pathCase,
        "line-opacity": 0.7,
        "line-width": byZoom(11, 1.6, 16, 4.5),
      },
    },
    {
      id: "path",
      type: "line",
      ...paths,
      paint: {
        "line-color": photo ? "#ffffff" : c.path,
        "line-width": byZoom(11, 0.8, 16, 2.2),
        "line-dasharray": [3, 1.4],
      },
    },
    {
      id: "bridge-case",
      type: "line",
      ...bridges,
      paint: { "line-color": photo ? "#0b121b" : c.ink, "line-width": byZoom(13, 4.4, 16, 10) },
    },
    {
      id: "bridge",
      type: "line",
      ...bridges,
      paint: { "line-color": photo ? "#ffffff" : c.pathCase, "line-width": byZoom(13, 2.2, 16, 6) },
    },
  ];
}

function trailLayers(): LayerSpecification[] {
  const round = { "line-cap": "round", "line-join": "round" } as const;
  return [
    {
      id: "trails-case",
      type: "line",
      source: "trails",
      layout: round,
      paint: { "line-color": "#ffffff", "line-width": byZoom(9, 2.5, 15, 7) },
    },
    {
      id: "trails",
      type: "line",
      source: "trails",
      layout: round,
      paint: { "line-color": "#b4531a", "line-width": byZoom(9, 1.2, 15, 3.6) },
    },
    // Wide and invisible, so thin lines are easy to click or tap.
    {
      id: TRAIL_HIT,
      type: "line",
      source: "trails",
      paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 20 },
    },
    {
      id: "route-case",
      type: "line",
      source: "route",
      layout: round,
      paint: { "line-color": "#0b121b", "line-width": byZoom(9, 5.6, 15, 10) },
    },
    {
      id: "route",
      type: "line",
      source: "route",
      layout: round,
      paint: { "line-color": "#38c6dc", "line-width": byZoom(9, 3.4, 15, 6.5) },
    },
    // Roads and trails that a park has closed.
    {
      id: "closure-case",
      type: "line",
      source: "closures",
      layout: round,
      paint: { "line-color": "#ffffff", "line-width": byZoom(9, 4.5, 15, 9) },
    },
    {
      id: "closure",
      type: "line",
      source: "closures",
      paint: {
        "line-color": "#d5303c",
        "line-width": byZoom(9, 2.8, 15, 6),
        "line-dasharray": [2, 0.9],
      },
    },
    // A part of a planned route that has no mapped path.
    {
      id: "route-gap",
      type: "line",
      source: "gaps",
      layout: round,
      paint: { "line-color": "#f0893e", "line-width": 4, "line-dasharray": [0.1, 2.2] },
    },
    {
      id: "draft-case",
      type: "line",
      source: "draft",
      filter: ["get", "onTrail"],
      layout: round,
      paint: { "line-color": "#0b121b", "line-width": 8 },
    },
    {
      id: "draft",
      type: "line",
      source: "draft",
      filter: ["get", "onTrail"],
      layout: round,
      paint: {
        "line-color": "#38c6dc",
        "line-width": 5,
      },
    },
    // No path is mapped here, so this must not look like one.
    {
      id: "draft-gap",
      type: "line",
      source: "draft",
      filter: ["!", ["get", "onTrail"]],
      layout: round,
      paint: { "line-color": "#f0893e", "line-width": 3.5, "line-dasharray": [0.1, 2.2] },
    },
    {
      id: "draft-hit",
      type: "line",
      source: "draft",
      paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 24 },
    },
  ];
}

/** Below the paths, so a trail stays the strongest thing here too. */
function landLayers(basemap: Basemap): LayerSpecification[] {
  const photo = basemap === "satellite";
  const red = photo ? "#ff7a7a" : "#d5484f";
  return [
    {
      id: "land-area",
      type: "fill",
      source: "land",
      minzoom: LAND_ZOOM,
      paint: {
        "fill-color": red,
        "fill-opacity": photo ? 0.2 : 0.11,
      },
    },
    {
      id: "land-edge",
      type: "line",
      source: "land",
      minzoom: LAND_ZOOM,
      layout: { "line-join": "round" },
      paint: {
        "line-color": red,
        "line-width": 1.8,
      },
    },
    {
      id: "heat",
      type: "circle",
      source: "heat",
      minzoom: HEAT_ZOOM,
      // Far out only the strong fires, or fields being burnt off would cover whole countries.
      filter: [">=", ["get", "heat"], ["step", ["zoom"], 25, 8, 10, 10, 0]],
      paint: {
        "circle-color": "#ff6a2b",
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 12, 9],
        "circle-blur": 0.5,
        "circle-opacity": 0.8,
      },
    },
    {
      id: "fire-area",
      type: "fill",
      source: "fires",
      paint: { "fill-color": "#e2502c", "fill-opacity": 0.3 },
    },
    {
      id: "fire-edge",
      type: "line",
      source: "fires",
      paint: { "line-color": "#e2502c", "line-width": 1.8 },
    },
  ];
}

function areaNames(c: Palette): LayerSpecification[] {
  const name = (source: string): LayerSpecification => ({
    id: `${source}-name`,
    type: "symbol",
    source,
    ...(source === "land" && { minzoom: LAND_ZOOM + 0.5 }),
    layout: {
      "text-field": [
        "format",
        ["get", "name"],
        {},
        "\n",
        {},
        ["get", "kind"],
        { "font-scale": 0.85, "text-font": ["literal", REGULAR] },
      ],
      "text-font": BOLD,
      "text-size": 11.5,
      "text-max-width": 9,
      // One area can lie in many map tiles, each of which would repeat the name.
      "text-padding": 60,
    },
    paint: { "text-color": c.areaInk, "text-halo-color": c.halo, "text-halo-width": 1.8 },
  });
  return [
    ...["land", "fires"].map(name),
    {
      id: "closure-name",
      type: "symbol",
      source: "closures",
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 260,
        "text-field": ["concat", "Closed: ", ["get", "name"]],
        "text-font": BOLD,
        "text-size": 12,
        "text-offset": [0, 1],
      },
      paint: { "text-color": c.areaInk, "text-halo-color": c.halo, "text-halo-width": 2 },
    },
  ];
}

function labelLayers(c: Palette, units: Units): LayerSpecification[] {
  const halo = { "text-halo-color": c.halo, "text-halo-width": 1.5 };
  return [
    {
      id: "river-name",
      type: "symbol",
      ...osm("waterway"),
      minzoom: 10,
      filter: ["any", ["==", ["get", "class"], "river"], [">=", ["zoom"], 12.5]],
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 320,
        "text-field": NAME,
        "text-font": ITALIC,
        "text-size": ["match", ["get", "class"], "river", 12.5, 11],
        "text-letter-spacing": 0.04,
      },
      paint: { "text-color": c.waterInk, ...halo },
    },
    {
      id: "path-name",
      type: "symbol",
      ...osm("transportation_name"),
      minzoom: 12.5,
      filter: ["==", ["get", "class"], "path"],
      layout: {
        "symbol-placement": "line",
        "text-field": NAME,
        "text-font": BOLD,
        "text-size": 11,
        "text-offset": [0, 0.9],
      },
      paint: { "text-color": c.pathInk, ...halo },
    },
    {
      id: "road-name",
      type: "symbol",
      ...osm("transportation_name"),
      minzoom: 13,
      filter: ["!=", ["get", "class"], "path"],
      layout: {
        "symbol-placement": "line",
        "text-field": NAME,
        "text-font": REGULAR,
        "text-size": 10,
      },
      paint: { "text-color": c.soft, ...halo },
    },
    {
      id: "water-name",
      type: "symbol",
      ...osm("water_name"),
      minzoom: 8,
      layout: { "text-field": NAME, "text-font": ITALIC, "text-size": 11.5, "text-max-width": 7 },
      paint: { "text-color": c.waterInk, ...halo },
    },
    {
      id: "park-name",
      type: "symbol",
      ...osm("park"),
      minzoom: 7.5,
      filter: ["all", ["has", "name"], ["<=", ["coalesce", ["get", "rank"], 1], 3]],
      layout: {
        "text-field": NAME, "text-font": BOLD, "text-size": 11.5, "text-max-width": 8,
        // Parks in several parts would otherwise repeat their name all over.
        "text-padding": 90,
      }, // prettier-ignore
      paint: { "text-color": c.parkInk, ...halo },
    },
    {
      id: "peak",
      type: "symbol",
      ...osm("mountain_peak"),
      minzoom: 9,
      filter: ["has", "name"],
      layout: {
        "text-field": [
          "format",
          "▲\n",
          { "font-scale": 0.7 },
          NAME,
          {},
          units === "metric"
            ? ["case", ["has", "ele"], ["concat", "\n", ["to-string", ["get", "ele"]], " m"], ""]
            : [
                "case",
                ["has", "ele_ft"],
                ["concat", "\n", ["to-string", ["get", "ele_ft"]], " ft"],
                "",
              ],
          { "font-scale": 0.85, "text-font": ["literal", REGULAR] },
        ],
        "text-font": BOLD,
        "text-size": 11,
        "text-max-width": 8,
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": c.ink, ...halo },
    },
    {
      id: "place-name",
      type: "symbol",
      ...osm("place"),
      layout: {
        "text-field": NAME,
        "text-font": REGULAR,
        "text-size": [
          "match",
          ["get", "class"],
          ["country", "state"],
          13,
          "city",
          14,
          "town",
          12.5,
          11,
        ],
        "text-max-width": 8,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 20],
      },
      paint: { "text-color": c.ink, ...halo },
    },
  ];
}

/** What the map tiles call each place, and the pictogram for it. */
const SIGHTS: [names: string[], kind: FacilityKind][] = [
  [["viewpoint"], "viewpoint"],
  [["camp_site"], "campsite"],
  [["alpine_hut", "wilderness_hut", "shelter"], "shelter"],
  [["drinking_water"], "water"],
  [["toilets"], "toilets"],
  [["picnic_site"], "picnic"],
  [["parking"], "parking"],
];
const SIGHT_NAMES = SIGHTS.flatMap(([names]) => names);

function markerLayers(c: Palette): LayerSpecification[] {
  const halo = { "text-halo-color": c.halo, "text-halo-width": 1.5 };
  const below = {
    "text-anchor": "top" as const,
    "text-offset": [0, 1.05] as [number, number],
    "text-optional": true,
    "text-max-width": 8,
    "text-size": 11,
  };
  return [
    {
      id: "sight",
      type: "symbol",
      ...osm("poi"),
      minzoom: 13,
      filter: [
        "all",
        ["match", ["get", "subclass"], SIGHT_NAMES, true, false],
        // Car parks and toilets only matter once someone looks for the trailhead.
        [
          "any",
          [">=", ["zoom"], 14.5],
          ["match", ["get", "subclass"], ["parking", "toilets", "picnic_site"], false, true],
        ],
      ],
      layout: {
        "icon-image": [
          "match",
          ["get", "subclass"],
          ...SIGHTS.flatMap(([names, kind]) => [names, `facility-${kind}`]),
          "",
        ] as unknown as ExpressionSpecification,
        "icon-size": byZoom(13, 0.62, 16, 0.92),
        "text-field": ["step", ["zoom"], "", 14.5, NAME],
        "text-font": REGULAR,
        ...below,
      },
      paint: { "text-color": c.ink, ...halo },
    },
    {
      id: "waterfall",
      type: "symbol",
      source: "waterfalls",
      minzoom: 8.5,
      layout: {
        "icon-image": "facility-waterfall",
        "icon-size": byZoom(9, 0.65, 14, 1),
        "text-field": ["step", ["zoom"], "", 10.5, ["get", "name"]],
        "text-font": ITALIC,
        "symbol-sort-key": ["-", ["get", "fame"]],
        ...below,
      },
      paint: { "text-color": c.waterInk, ...halo },
    },
    {
      id: "facilities",
      type: "symbol",
      source: "facilities",
      layout: {
        "icon-image": ["concat", "facility-", ["get", "kind"]],
        "icon-size": byZoom(11, 0.7, 15, 1),
        // Practical stops win when icons compete for space.
        "symbol-sort-key": ["get", "order"],
      },
    },
    ...["nearby", "points"].map((source): LayerSpecification => ({
      id: source,
      type: "symbol",
      source,
      layout: {
        "icon-image": ["get", "icon"],
        "icon-size": 1.05,
        "icon-allow-overlap": true,
        "text-field": ["get", "name"],
        "text-font": BOLD,
        ...below,
      },
      paint: { "text-color": c.ink, ...halo, "text-halo-width": 2 },
    })),
    {
      id: "marks",
      type: "circle",
      source: "marks",
      paint: {
        "circle-radius": 7,
        "circle-color": ["get", "color"],
        "circle-stroke-color": "#0b121b",
        "circle-stroke-width": 2.5,
      },
    },
  ];
}
