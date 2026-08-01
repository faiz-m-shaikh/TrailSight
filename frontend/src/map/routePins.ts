/** The pins of a route being drawn: drag to move, and the line between them. */

import * as maplibregl from "maplibre-gl";

import { nearestPoint, type Line, type Position } from "@/core/geo";
import { snapToTrail, type Leg } from "@/data/routing";
import { useApp } from "@/state/app";
import { useRoute, type RoutePoint } from "@/state/route";
import { EMPTY, NAMED_LAYERS, PATH_LAYER, TRAIL_HIT } from "./style";

export const DRAFT_HIT = "draft-hit";

export class RoutePins {
  private pins = new Map<string, maplibregl.Marker>();
  private unsubscribe: () => void;

  constructor(private map: maplibregl.Map) {
    this.unsubscribe = useRoute.subscribe(() => this.update());
    this.update();
  }

  dispose(): void {
    this.unsubscribe();
    this.pins.forEach((pin) => pin.remove());
  }

  /** Also called after a style change, which empties the sources. */
  update(): void {
    const { drawing, points, legs } = useRoute.getState();
    const shown = drawing ? points : [];
    const source = this.map.getSource("draft") as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      ...EMPTY,
      features: shown
        .slice(1)
        .flatMap((point, index) => toFeatures(shown[index], point, legs[index], index)),
    });

    const wanted = new Set(shown.map(({ id }) => id));
    for (const [id, pin] of this.pins) {
      if (wanted.has(id)) continue;
      pin.remove();
      this.pins.delete(id);
    }
    shown.forEach((point, index) => {
      const pin = this.pins.get(point.id) ?? this.createPin(point);
      pin.setLngLat(point.position);
      const element = pin.getElement();
      element.dataset.end = index === 0 ? "start" : index === shown.length - 1 ? "finish" : "";
      element.dataset.settling = String(Boolean(point.isSettling));
      element.setAttribute("aria-label", `${point.name ?? `Point ${index + 1}`}. Drag to move it.`);
      element.children[0].textContent = String(index + 1);
      element.children[1].textContent = point.name ?? "";
    });
  }

  private createPin({ id, position }: RoutePoint): maplibregl.Marker {
    const element = document.createElement("div");
    element.className = "route-pin";
    element.append(document.createElement("span"), document.createElement("em"));
    const pin = new maplibregl.Marker({ element, draggable: true })
      .setLngLat(position)
      .addTo(this.map);
    pin.on("dragend", () => {
      const at = pin.getLngLat().wrap();
      const drawn = nearestPath(this.map, this.map.project(at));
      element.dataset.settling = "true";
      snapToTrail(drawn ?? [at.lng, at.lat])
        .then((spot) => {
          if (spot) return useRoute.getState().move(id, spot);
          useApp.getState().notify("No trail is mapped within 4 km of there");
          this.update();
        })
        .catch(() => this.update());
    });
    // Without this, letting go of a pin would also count as a click on the map.
    element.addEventListener("click", (event) => event.stopPropagation());
    this.pins.set(id, pin);
    return pin;
  }
}

const REACH_PX = 26;

/** The place on a drawn path that is closest to a spot on the screen, if one is near enough. */
function nearestPath(map: maplibregl.Map, { x, y }: maplibregl.Point): Position | null {
  const at = map.unproject([x, y]);
  const found = map.queryRenderedFeatures(
    [
      [x - REACH_PX, y - REACH_PX],
      [x + REACH_PX, y + REACH_PX],
    ],
    { layers: [PATH_LAYER, TRAIL_HIT].filter((id) => map.getLayer(id)) },
  );
  const lines = found.flatMap(({ geometry }) =>
    geometry.type === "LineString"
      ? [geometry.coordinates as Line]
      : geometry.type === "MultiLineString"
        ? (geometry.coordinates as Line[])
        : [],
  );
  return nearestPoint([at.lng, at.lat], lines);
}

const NAME_REACH_PX = 14;

/** The summit, waterfall or viewpoint that was tapped, if its name is on the map. */
function nameAt(map: maplibregl.Map, at: maplibregl.LngLat): string | null {
  const { x, y } = map.project(at);
  const [found] = map.queryRenderedFeatures(
    [
      [x - NAME_REACH_PX, y - NAME_REACH_PX],
      [x + NAME_REACH_PX, y + NAME_REACH_PX],
    ],
    { layers: NAMED_LAYERS.filter((id) => id !== "park-name" && map.getLayer(id)) },
  );
  return (found?.properties["name:en"] ?? found?.properties.name ?? null) as string | null;
}

/** Moves a new point onto the closest trail. A route only ever runs along real paths. */
export async function settlePoint(id: string, at: Position): Promise<void> {
  const { settle } = useRoute.getState();
  const { notify } = useApp.getState();
  try {
    const spot = await snapToTrail(at);
    settle(id, spot);
    if (!spot) notify("No trail is mapped within 4 km of there");
  } catch {
    settle(id, null);
    notify("The trails could not load. Check your connection");
  }
}

/** Adds a tapped point, at the end or in between the points of a leg. */
export function addRoutePoint(map: maplibregl.Map, at: maplibregl.LngLat, index?: number): void {
  const { lng, lat } = at.wrap();
  // A path drawn right below the finger is what was meant, even if another is a little closer.
  const position = nearestPath(map, map.project(at)) ?? ([lng, lat] as Position);
  const id = useRoute.getState().add(position, nameAt(map, at), index);
  if (id) void settlePoint(id, position);
  else useApp.getState().notify("A route can have up to 60 points");
}

function toFeatures(
  from: RoutePoint,
  to: RoutePoint,
  leg: Leg | null | undefined,
  index: number,
): GeoJSON.Feature[] {
  // Nothing is drawn until the way is known, because a straight line would look like a trail.
  const parts = leg?.parts ?? [];
  return parts.map(({ line, onTrail }) => ({
    type: "Feature",
    properties: { index, onTrail },
    geometry: { type: "LineString", coordinates: line },
  }));
}
