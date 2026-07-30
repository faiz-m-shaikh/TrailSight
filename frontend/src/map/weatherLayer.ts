/**
 * Shows one weather view on a MapLibre map and keeps it in step with the clock.
 *
 * Past hours use radar or satellite pictures where they exist, everything else is drawn from the
 * model. Neighbouring pictures are preloaded as hidden layers, so playing never flashes blank.
 */

import type { CanvasSource, Map as MapLibre } from "maplibre-gl";

import type { Bounds } from "@/core/geo";
import { contains } from "./areas";
import type { FieldFrames } from "./fieldFrames";
import { FieldRenderer, type AuroraInputs } from "./fieldRenderer";
import { frameAt, type ObservedLayer } from "./observed";
import { Rainfall, Snowfall, WindParticles, type Particles } from "./particles";
import { WEATHER_BEFORE, WEATHER_ZOOM } from "./style";
import type { WeatherView } from "./views";

const FIELD_ID = "weather-field";
const observedId = (index: number, part: number) => `weather-observed-${index}-${part}`;
const FRAMES_AHEAD = 2;
/** Fields are smooth, so half the screen's resolution looks the same and draws much faster. */
const RESOLUTION = 0.5;
const VIEW_MARGIN = 0.3;

export interface WeatherContent {
  view: WeatherView;
  field: FieldFrames | null;
  /** Wind aloft, for views that move with it. */
  steering: FieldFrames | null;
  /** Precipitation, when falling snow is drawn over another field. */
  snowfall: FieldFrames | null;
  observed: ObservedLayer | null;
  aurora: AuroraInputs | null;
}

export type ShownSource = "observed" | "model" | null;

function boundsOnScreen(map: MapLibre): Bounds {
  const view = map.getBounds();
  return {
    west: view.getWest(),
    east: view.getEast(),
    south: Math.max(view.getSouth(), -85),
    north: Math.min(view.getNorth(), 85),
  };
}

export class WeatherLayer {
  private renderer: FieldRenderer | null = null;
  private particles: Particles | null = null;
  private content: WeatherContent | null = null;
  private time = 0;
  /** The part of the world that the last picture covers. */
  private drawn: Bounds | null = null;
  private shown = new Set<number>();

  constructor(
    private map: MapLibre,
    private particleCanvas: HTMLCanvasElement,
  ) {
    map.on("move", this.follow);
    map.on("moveend", this.redraw);
    map.on("resize", this.redraw);
  }

  setContent(content: WeatherContent | null): void {
    this.removeLayers();
    this.drawn = null;
    this.content = content;
    for (const frames of [content?.field, content?.steering, content?.snowfall]) {
      if (frames) frames.onLoad = this.redraw;
    }
    this.particles?.dispose();
    this.particles = content && this.createParticles(content);
    this.particles?.setTime(this.time);
    this.redraw();
  }

  private createParticles({ view, field, steering, snowfall }: WeatherContent): Particles | null {
    if (view.id === "wind" && field) return new WindParticles(this.map, this.particleCanvas, field);
    if (view.id === "rain" && field && steering) {
      return new Rainfall(this.map, this.particleCanvas, field, steering);
    }
    if (snowfall && steering) {
      return new Snowfall(this.map, this.particleCanvas, snowfall, steering);
    }
    return null;
  }

  /** A new base style drops all layers, so they are added again. */
  restore(): void {
    this.shown.clear();
    this.redraw();
  }

  setTime(time: number): void {
    this.time = time;
    this.particles?.setTime(time);
    this.redraw();
  }

  /** Which kind of data is on screen for the current time. */
  get source(): ShownSource {
    if (!this.content) return null;
    if (this.observedIndex(this.time) !== null) return "observed";
    const { field } = this.content;
    return field && this.time >= field.start ? "model" : null;
  }

  isReady(time: number): boolean {
    const { content } = this;
    if (!content) return true;
    const index = this.observedIndex(time);
    if (index === null) {
      return [content.field, content.steering, content.snowfall].every(
        (frames) => frames?.isReady(time) ?? true,
      );
    }
    return content.observed!.frames[index].tiles.every((_, part) => {
      const id = observedId(index, part);
      return Boolean(this.map.getSource(id)) && this.map.isSourceLoaded(id);
    });
  }

  dispose(): void {
    this.map.off("move", this.follow);
    this.map.off("moveend", this.redraw);
    this.map.off("resize", this.redraw);
    this.particles?.dispose();
    this.renderer?.dispose();
  }

  /** The picture lies on the map and moves along, so it only needs drawing beyond its edge. */
  private follow = (): void => {
    if (!this.drawn || !contains(this.drawn, boundsOnScreen(this.map))) this.redraw();
  };

  private redraw = (): void => {
    if (!this.content || !this.map.getLayer(WEATHER_BEFORE)) return;
    const index = this.observedIndex(this.time);
    this.showObserved(index);
    this.drawField(index === null);
  };

  private observedIndex(time: number): number | null {
    const observed = this.content?.observed;
    if (!observed) return null;
    const { lng, lat } = this.map.getCenter().wrap();
    return observed.covers({ longitude: lng, latitude: lat }) ? frameAt(observed, time) : null;
  }

  private showObserved(current: number | null): void {
    const observed = this.content!.observed;
    if (!observed) return;
    const wanted = new Set<number>();
    if (current !== null) {
      const last = Math.min(current + FRAMES_AHEAD, observed.frames.length - 1);
      for (let index = current; index <= last; index++) wanted.add(index);
    }
    for (const index of this.shown) {
      if (!wanted.has(index)) this.removeObserved(index);
    }
    for (const index of wanted) {
      observed.frames[index].tiles.forEach((url, part) => {
        const id = observedId(index, part);
        if (!this.map.getSource(id)) {
          this.map.addSource(id, {
            type: "raster",
            tiles: [url],
            tileSize: 256,
            maxzoom: observed.maxZoom,
            attribution: observed.credit,
          });
          this.map.addLayer(
            {
              id,
              type: "raster",
              source: id,
              paint: { "raster-opacity": 0, "raster-fade-duration": 0 },
            },
            WEATHER_BEFORE,
          );
        }
        const opacity = index === current ? observed.opacity : 0;
        if (this.map.getPaintProperty(id, "raster-opacity") !== opacity) {
          this.map.setPaintProperty(id, "raster-opacity", opacity);
        }
      });
      this.shown.add(index);
    }
  }

  private drawField(visible: boolean): void {
    const { view, field, aurora, steering } = this.content!;
    const moment = visible && field && this.time >= field.start ? field.at(this.time) : null;
    this.particles?.setVisible(moment !== null);
    if (!moment || !field) {
      // While the next hour loads, the last drawing stays up. Outside the data it is removed.
      const isLoading = visible && field && this.time >= field.start;
      if (!isLoading) this.renderer?.clear();
      this.refreshCanvas();
      return;
    }
    this.renderer ??= new FieldRenderer();
    const { clientWidth, clientHeight } = this.map.getCanvas();
    this.renderer.resize(
      Math.max(2, Math.round(clientWidth * RESOLUTION)),
      Math.max(2, Math.round(clientHeight * RESOLUTION)),
    );
    const bounds = this.viewBounds();
    const wind = view.drifts ? steering?.at(this.time) : null;
    this.renderer.draw({
      view,
      moment,
      channels: field.channels,
      bounds,
      projection: "mercator",
      time: this.time,
      aurora: aurora ?? undefined,
      steering: wind ? { moment: wind, channel: steering!.channels[0] } : undefined,
    });
    this.placeCanvas(bounds);
    this.drawn = bounds;
  }

  private viewBounds(): Bounds {
    const view = boundsOnScreen(this.map);
    const [width, height] = [view.east - view.west, view.north - view.south];
    const west = view.west - width * VIEW_MARGIN;
    return {
      west,
      east: Math.min(view.east + width * VIEW_MARGIN, west + 360),
      south: Math.max(view.south - height * VIEW_MARGIN, -85),
      north: Math.min(view.north + height * VIEW_MARGIN, 85),
    };
  }

  private placeCanvas({ west, south, east, north }: Bounds): void {
    const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ];
    const source = this.map.getSource(FIELD_ID) as CanvasSource | undefined;
    if (source) {
      source.setCoordinates(coordinates);
      this.refreshCanvas();
      return;
    }
    this.map.addSource(FIELD_ID, {
      type: "canvas",
      canvas: this.renderer!.canvas,
      coordinates,
      animate: false,
    } as never);
    this.map.addLayer(
      {
        id: FIELD_ID,
        type: "raster",
        source: FIELD_ID,
        paint: {
          "raster-fade-duration": 0,
          // The model knows nothing smaller than about 25 km, so up close it would only tint the map.
          "raster-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            WEATHER_ZOOM,
            1,
            WEATHER_ZOOM + 1.5,
            0,
          ],
        },
      },
      WEATHER_BEFORE,
    );
  }

  /** MapLibre copies a canvas only while it plays, so play for the length of one copy. */
  private refreshCanvas(): void {
    const source = this.map.getSource(FIELD_ID) as CanvasSource | undefined;
    source?.play();
    source?.pause();
    this.map.triggerRepaint();
  }

  private removeObserved(index: number): void {
    for (let part = 0; ; part++) {
      const id = observedId(index, part);
      if (!this.map.getSource(id)) break;
      this.map.removeLayer(id);
      this.map.removeSource(id);
    }
    this.shown.delete(index);
  }

  private removeLayers(): void {
    [...this.shown].forEach((index) => this.removeObserved(index));
    if (this.map.getSource(FIELD_ID)) {
      this.map.removeLayer(FIELD_ID);
      this.map.removeSource(FIELD_ID);
    }
  }
}
