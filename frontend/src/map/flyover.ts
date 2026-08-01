/** Moves the camera along a trail in 3D, slowly enough to see where it leads. */

import type * as maplibregl from "maplibre-gl";

import type { Line, Position } from "@/core/geo";
import type { ProfilePoint } from "@/core/hike";
import { Track, frameAt, planFrames, previewSeconds, type Frame } from "@/core/tour";
import { hasAerialPhotos } from "@/data/imagery";
import { surveyHorizon, type PitchLimit } from "./horizon";
import { listenForTurns, type Turn } from "./orbit";
import { TourLine, type TourView } from "./tourLine";

export const EXAGGERATION = 1.25;
const PITCH = 60;
/** Used where the land around could not be measured. */
const CAREFUL_PITCH = 48;
const CONTROLS_PX = 250;
const [MOST_IN, MOST_OUT] = [3, 3.5];
/** Closer than this the pictures only get blurry, with and without aerial photographs. */
const [SHARP_ZOOM, SOFT_ZOOM] = [17.6, 15.6];
/** Share of a change that is left after a second, so that nothing jumps. */
const [EASE_TURN, EASE_PITCH] = [0.0006, 0.06];
/** Longest wait for the pictures of the start. */
const PATIENCE_MS = 6000;
/** Useful on a flat map, but in the way when looking at the land itself. The preview has its own line. */
const DETAILS = [
  "contour", "contour-height", "land-area", "land-edge", "land-name", "park-name", "path-name",
  "route", "route-case", "trails", "trails-case",
]; // prettier-ignore

export interface FlyoverReport {
  share: number;
  playing: boolean;
}

interface View {
  bearing: number;
  pitch: number;
  zoom: number;
}
const STRAIGHT: View = { bearing: 0, pitch: 0, zoom: 0 };

export class Flyover {
  private readonly track: Track;
  private readonly frames: Frame[];
  private readonly seconds: number;
  private readonly closest: number;
  private readonly line: TourLine;
  private readonly stopListening: () => void;
  private limit: PitchLimit = () => CAREFUL_PITCH;
  private share = 0;
  private speed = 1;
  private playing = false;
  private active = true;
  private animation = 0;
  private previous = 0;
  /** What someone added to the planned view, and what is shown of it while it eases there. */
  private wanted = STRAIGHT;
  private shown = STRAIGHT;
  private pitch = CAREFUL_PITCH;

  constructor(
    private map: maplibregl.Map,
    canvas: HTMLCanvasElement,
    line: Line,
    profile: ProfilePoint[],
    private report: (state: FlyoverReport) => void,
    private onTouch: () => void,
  ) {
    this.track = new Track(line, profile);
    this.frames = planFrames(this.track);
    const [longitude, latitude] = line[0];
    this.closest = hasAerialPhotos({ longitude, latitude }) ? SHARP_ZOOM : SOFT_ZOOM;
    this.seconds = previewSeconds(this.track.length);
    this.line = new TourLine(map, canvas, line);
    map.setCenterClampedToGround(false);
    // Keeps the dot in the middle of what the controls leave free.
    map.setPadding({ top: 0, bottom: CONTROLS_PX, left: 0, right: 0 });
    // The map's own gestures would fight with the moving camera.
    this.setGestures(false);
    this.stopListening = listenForTurns(map.getCanvasContainer(), this.turn);
  }

  /** Goes to the start and waits until it can be seen. */
  async prepare(): Promise<void> {
    await surveyHorizon(this.track, EXAGGERATION)
      .then((limit) => (this.limit = limit))
      // Seen from higher up, less stands in the way.
      .catch(() => {});
    if (!this.active) return;
    this.pitch = this.pitchNow();
    this.showDetails(false);
    this.update();
    await Promise.race([
      this.map.once("idle"),
      new Promise((resolve) => setTimeout(resolve, PATIENCE_MS)),
    ]);
    if (!this.active) return;
    // A change of the look of the map brings them back.
    this.showDetails(false);
    this.previous = performance.now();
    this.animation = requestAnimationFrame(this.step);
  }

  play(): void {
    if (this.share >= 1) this.seek(0);
    this.playing = true;
    this.report({ share: this.share, playing: true });
  }

  pause(): void {
    this.playing = false;
    this.report({ share: this.share, playing: false });
  }

  seek(share: number): void {
    this.share = Math.min(Math.max(share, 0), 1);
    this.report({ share: this.share, playing: this.playing });
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  turn = (turn: Turn): void => {
    const { bearing, pitch, zoom } = this.wanted;
    this.wanted = {
      bearing: bearing + (turn.bearing ?? 0),
      pitch: Math.min(Math.max(pitch + (turn.pitch ?? 0), -PITCH), 25),
      zoom: Math.min(Math.max(zoom + (turn.zoom ?? 0), -MOST_OUT), this.mostIn()),
    };
    this.onTouch();
  };

  private mostIn(): number {
    return Math.min(MOST_IN, Math.max(this.closest - frameAt(this.frames, this.share).zoom, 0));
  }

  /** Back to the planned view, turning the short way round. */
  straighten(): void {
    const turns = Math.round(this.shown.bearing / 360) * 360;
    this.wanted = { ...STRAIGHT, bearing: turns };
    this.onTouch();
  }

  dispose(): void {
    this.active = false;
    this.playing = false;
    cancelAnimationFrame(this.animation);
    this.stopListening();
    this.setGestures(true);
    this.map.stop();
    this.showDetails(true);
    this.line.clear();
    this.map.setCenterClampedToGround(true);
  }

  private setGestures(isOn: boolean): void {
    const { dragPan, dragRotate, scrollZoom, touchZoomRotate, touchPitch, doubleClickZoom, keyboard, boxZoom } = this.map; // prettier-ignore
    for (const handler of [dragPan, dragRotate, scrollZoom, touchZoomRotate, touchPitch, doubleClickZoom, keyboard, boxZoom]) {
      if (isOn) handler.enable();
      else handler.disable();
    } // prettier-ignore
  }

  private showDetails(isShown: boolean): void {
    for (const id of DETAILS) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, "visibility", isShown ? "visible" : "none");
      }
    }
  }

  private step = (now: number): void => {
    // A tab in the background stands still, and must not jump ahead when it comes back.
    const passed = Math.min(now - this.previous, 100) / 1000;
    this.previous = now;
    if (this.playing) {
      this.share = Math.min(this.share + (passed * this.speed) / this.seconds, 1);
      if (this.share >= 1) this.playing = false;
      this.report({ share: this.share, playing: this.playing });
    }
    this.ease(passed);
    this.update();
    this.animation = requestAnimationFrame(this.step);
  };

  private ease(passed: number): void {
    const towards = (from: number, to: number, left: number) => to + (from - to) * left ** passed;
    this.shown = {
      bearing: towards(this.shown.bearing, this.wanted.bearing, EASE_TURN),
      pitch: this.wanted.pitch,
      zoom: towards(this.shown.zoom, this.wanted.zoom, EASE_TURN),
    };
    this.pitch = towards(this.pitch, this.pitchNow(), EASE_PITCH);
  }

  /** As flat as was asked for, unless a mountain would hide the dot. */
  private pitchNow(): number {
    const { bearing } = frameAt(this.frames, this.share);
    const limit = this.limit(this.share, bearing + this.shown.bearing);
    return Math.max(Math.min(PITCH + this.wanted.pitch, limit), 0);
  }

  private update(): void {
    const frame = frameAt(this.frames, this.share);
    const dot = this.track.positionAt(this.share);
    // From close by the dot itself is followed, or it would leave the screen in a bend.
    const close = Math.min(Math.max(this.shown.zoom / 1.5, 0), 1);
    const between = (from: number, to: number) => from + (to - from) * close;
    const center: Position = [between(frame.center[0], dot[0]), between(frame.center[1], dot[1])];
    const view: TourView = {
      center,
      elevation: between(frame.elevation, this.track.elevationAt(this.share)) * EXAGGERATION,
      bearing: frame.bearing + this.shown.bearing,
      pitch: this.pitch,
      zoom: frame.zoom + this.shown.zoom,
    };
    this.map.jumpTo(view);
    this.line.draw(this.share, dot, view);
  }
}
