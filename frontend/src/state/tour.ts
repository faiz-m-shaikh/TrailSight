"use client";

import { create } from "zustand";

import type { Line } from "@/core/geo";
import type { ProfilePoint } from "@/core/hike";
import type { CameraView } from "@/map/camera";
import { useApp, type Basemap, type Dimension } from "./app";

export interface Tour {
  name: string;
  /** Every bend of the trail, in the direction in which it is walked. */
  line: Line;
  profile: ProfilePoint[];
  /** The walk goes back the same way, which the preview leaves out. */
  isReturn: boolean;
}

/** What the map does when asked, set by it once the flight is ready. */
export interface Pilot {
  play: () => void;
  pause: () => void;
  seek: (share: number) => void;
  setSpeed: (speed: number) => void;
  turn: (turn: { bearing?: number; zoom?: number }) => void;
  straighten: () => void;
}

/** How the map looked before, to go back to. */
interface Before {
  camera: CameraView;
  basemap: Basemap;
  dimension: Dimension;
}

interface TourState {
  tour: Tour | null;
  /** The map is covered while it changes place, so nobody flies through mountains. */
  isCovered: boolean;
  share: number;
  playing: boolean;
  speed: number;
  /** When someone last turned, zoomed or jumped. */
  touched: number;
  pilot: Pilot | null;
  before: Before | null;
  start: (tour: Tour) => void;
  stop: () => void;
  uncover: () => void;
  toggle: () => void;
  seek: (share: number) => void;
  setSpeed: (speed: number) => void;
  touch: () => void;
  report: (state: { share: number; playing: boolean }) => void;
  setPilot: (pilot: Pilot | null) => void;
}

/** Must be as long as the transition of `.tour-cover`. */
const COVER_MS = 380;
/** A preview that is opened and closed at once must not run both ways at the same time. */
let change = 0;

/** Watching a trail before walking it. */
export const useTour = create<TourState>()((set, get) => {
  const underCover = (act: () => void) => {
    set({ isCovered: true });
    clearTimeout(change);
    change = window.setTimeout(act, COVER_MS);
  };
  return {
    tour: null,
    isCovered: false,
    share: 0,
    playing: false,
    speed: 1,
    touched: 0,
    pilot: null,
    before: null,
    start: (tour) => {
      if (get().tour || get().isCovered) return;
      underCover(() => {
        const app = useApp.getState();
        const { basemap, dimension } = app;
        // With weather on the map, the trail is what was looked at before that.
        const camera = app.before ?? app.camera;
        app.setWeather(null);
        app.setBasemap("satellite");
        app.setDimension("3d");
        set({ tour, share: 0, playing: false, speed: 1, touched: 0, before: { camera, basemap, dimension } }); // prettier-ignore
      });
    },
    stop: () => {
      get().pilot?.pause();
      underCover(() => {
        const app = useApp.getState();
        const { before } = get();
        set({ tour: null, share: 0, playing: false });
        if (!before) return;
        app.setBasemap(before.basemap);
        app.setDimension(before.dimension);
      });
    },
    uncover: () => set({ isCovered: false }),
    toggle: () => (get().playing ? get().pilot?.pause() : get().pilot?.play()),
    seek: (share) => {
      get().pilot?.seek(share);
      get().touch();
    },
    setSpeed: (speed) => {
      get().pilot?.setSpeed(speed);
      set({ speed });
    },
    touch: () => set({ touched: Date.now() }),
    report: (state) => set(state),
    setPilot: (pilot) => set({ pilot }),
  };
});
