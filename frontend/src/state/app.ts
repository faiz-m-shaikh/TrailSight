"use client";

import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { Bounds, Coordinates, Line } from "@/core/geo";
import type { Place } from "@/core/place";
import type { Trail } from "@/core/trail";
import type { NearbyPlace } from "@/data/nearby";
import type { Facility } from "@/data/overpass";
import type { CameraView } from "@/map/camera";
import type { ViewId } from "@/map/views";

export type Tab = "hike" | "sources";
export type Basemap = "map" | "satellite";
/** How far the panel is pulled up on a phone. */
export type SheetStop = "low" | "half" | "full";
export type Dimension = "2d" | "3d";

/** A request to move the camera. A new object makes the map act on it. */
export type CameraMove = { to: Partial<CameraView> } | { fit: Bounds; isFlat?: boolean };

export interface Closure {
  name: string;
  lines: Line[];
}

interface AppState {
  tab: Tab;
  sheet: SheetStop;
  /** A short confirmation shown over the map, such as "Saved". */
  notice: string | null;
  /** Whether search results are shown in place of the page. */
  isSearching: boolean;
  place: Place | null;
  /** Trails around the place, and other things the open panel wants on the map. */
  trails: Trail[];
  trail: Trail | null;
  facilities: Facility[];
  /** Parking, beds or supplies that are being chosen from. */
  nearby: NearbyPlace[];
  /** Roads and trails that a park has closed. */
  closures: Closure[];
  /** Where people set off on the open trail, once that is known. */
  trailhead: Coordinates | null;
  /** Position along the open trail that is being pointed at in the profile. */
  cursor: Coordinates | null;

  /** Days from today. */
  day: number;
  /** Chosen start time, or null for the best one. */
  start: number | null;

  basemap: Basemap;
  dimension: Dimension;
  weather: ViewId | null;
  /** Whether light pollution is drawn on the map. Takes the place of the weather. */
  showsDarkSky: boolean;
  /** Point whose weather value is shown on the map. */
  probe: Coordinates | null;
  /** Where the map was before it zoomed out for the weather. */
  before: CameraView | null;
  camera: CameraView;
  move: CameraMove | null;

  setTab: (tab: Tab) => void;
  setSheet: (sheet: SheetStop) => void;
  notify: (notice: string | null) => void;
  setSearching: (isSearching: boolean) => void;
  openPlace: (place: Place | null, options?: { fly?: boolean }) => void;
  openTrail: (trail: Trail | null) => void;
  show: (
    items: Partial<
      Pick<AppState, "trails" | "facilities" | "nearby" | "closures" | "cursor" | "trailhead">
    >,
  ) => void;
  setPlan: (plan: Partial<Pick<AppState, "day" | "start">>) => void;
  setBasemap: (basemap: Basemap) => void;
  setDimension: (dimension: Dimension) => void;
  setWeather: (view: ViewId | null) => void;
  setDarkSky: (showsDarkSky: boolean) => void;
  setProbe: (probe: Coordinates | null) => void;
  reportCamera: (camera: CameraView) => void;
  moveCamera: (move: CameraMove) => void;
}

/** Wide enough to see what the weather does around a trail. */
const WEATHER_VIEW_ZOOM = 7;
const START: CameraView = { latitude: 39.6, longitude: -105.9, zoom: 4.2, bearing: 0, pitch: 0 };

const raised = (sheet: SheetStop): SheetStop => (sheet === "low" ? "half" : sheet);

/** Zooms out to what lies over the whole region, and back to the trail or place afterwards. */
function lookAround({ camera, before, weather, showsDarkSky }: AppState, isOn: boolean) {
  if (!isOn) return { probe: null, before: null, ...(before && { move: { to: before } }) };
  const isClose = !weather && !showsDarkSky && camera.zoom > WEATHER_VIEW_ZOOM;
  return {
    probe: null,
    // This is looked at on the map, so the panel makes room for it.
    sheet: "low" as const,
    ...(isClose && { before: camera, move: { to: { zoom: WEATHER_VIEW_ZOOM } } }),
  };
}

const ZOOM: Partial<Record<Place["kind"], number>> = { range: 9, park: 11, town: 11.5 };
const DEFAULT_ZOOM = 12.2;

export const useApp = create<AppState>()((set, get) => ({
  tab: "hike",
  sheet: "half",
  notice: null,
  isSearching: false,
  place: null,
  trails: [],
  trail: null,
  facilities: [],
  nearby: [],
  closures: [],
  trailhead: null,
  cursor: null,
  day: 0,
  start: null,
  basemap: "map",
  dimension: "2d",
  weather: null,
  showsDarkSky: false,
  probe: null,
  before: null,
  camera: START,
  move: null,

  setTab: (tab) => set({ tab, sheet: raised(get().sheet) }),
  setSheet: (sheet) => set({ sheet }),
  notify: (notice) => set({ notice }),
  setSearching: (isSearching) => set({ isSearching }),
  openPlace: (place, { fly = true } = {}) =>
    set({
      place,
      sheet: raised(get().sheet),
      trail: null,
      trails: [],
      facilities: [],
      closures: [],
      cursor: null,
      trailhead: null,
      start: null,
      ...(place &&
        fly && {
          move: {
            to: {
              latitude: place.latitude,
              longitude: place.longitude,
              zoom: ZOOM[place.kind] ?? DEFAULT_ZOOM,
            },
          },
        }),
    }),
  openTrail: (trail) =>
    set({
      trail,
      sheet: raised(get().sheet),
      facilities: [],
      cursor: null,
      trailhead: null,
      start: null,
      ...(trail ? { tab: "hike" } : !get().place && { trails: [], closures: [], nearby: [] }),
    }),
  show: (items) => set(items),
  setPlan: (plan) =>
    // A start time belongs to one day, so changing the day goes back to the best start.
    set(plan.day !== undefined && plan.day !== get().day ? { start: null, ...plan } : plan),
  setBasemap: (basemap) => set({ basemap }),
  setDimension: (dimension) => set({ dimension }),
  setWeather: (weather) =>
    set({ ...lookAround(get(), weather !== null), weather, showsDarkSky: false }),
  setDarkSky: (showsDarkSky) =>
    set({ ...lookAround(get(), showsDarkSky), showsDarkSky, weather: null }),
  setProbe: (probe) => set({ probe }),
  reportCamera: (camera) => set({ camera }),
  moveCamera: (move) => set({ move }),
}));

/** Several values at once. The component is only drawn again when one of them changes. */
export const usePick = <K extends keyof AppState>(...keys: K[]): Pick<AppState, K> =>
  useApp(
    useShallow(
      (state) => Object.fromEntries(keys.map((key) => [key, state[key]])) as Pick<AppState, K>,
    ),
  );
