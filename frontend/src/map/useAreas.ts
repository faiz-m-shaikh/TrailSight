"use client";

import { useQuery } from "@tanstack/react-query";
import type * as maplibregl from "maplibre-gl";
import { useEffect } from "react";

import type { Bounds } from "@/core/geo";
import { loadFires } from "@/data/hazards";
import { useApp } from "@/state/app";
import { contains, fetchFireAreas, fetchLandAreas, toFeatures, widen } from "./areas";
import { EMPTY, HEAT_ZOOM, LAND_ZOOM } from "./style";

/** A new zoom this far from the loaded one needs finer or coarser outlines. */
const ZOOM_STEP = 1.6;
/** Fires change by the hour, so a page that stays open keeps asking. */
const FIRES_AGAIN_MS = 30 * 60_000;

const fill = (map: maplibregl.Map, source: string, features: GeoJSON.Feature[]) =>
  (map.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData({ ...EMPTY, features });

/** Keeps tribal land loaded for wherever the map is looked at. */
function useLand(map: maplibregl.Map | null): void {
  useEffect(() => {
    if (!map) return;
    let loaded: { bounds: Bounds; zoom: number } | null = null;
    let running: AbortController | null = null;
    const update = async () => {
      const [zoom, box] = [map.getZoom(), map.getBounds()];
      const view = { west: box.getWest(), south: box.getSouth(), east: box.getEast(), north: box.getNorth() }; // prettier-ignore
      if (zoom < LAND_ZOOM) return;
      const isCovered = loaded && contains(loaded.bounds, view);
      if (isCovered && Math.abs(loaded!.zoom - zoom) < ZOOM_STEP) return;
      running?.abort();
      const request = (running = new AbortController());
      const bounds = widen(view);
      const areas = await fetchLandAreas(bounds, zoom, request.signal).catch(() => null);
      if (!areas || request.signal.aborted) return;
      loaded = { bounds, zoom };
      fill(map, "land", toFeatures(areas));
    };
    const onMove = () => void update();
    onMove();
    map.on("moveend", onMove);
    return () => {
      running?.abort();
      map.off("moveend", onMove);
    };
  }, [map]);
}

/** Tribal land, fires and closures, which are always on the map. */
export function useAreas(map: maplibregl.Map | null): void {
  const closures = useApp((state) => state.closures);
  const isClose = useApp((state) => state.camera.zoom > HEAT_ZOOM);
  useLand(map);

  // The conditions of each trail report a failure. The map just stays without them.
  const fires = useQuery({
    queryKey: ["fire-areas"],
    queryFn: ({ signal }) => fetchFireAreas(signal),
    staleTime: FIRES_AGAIN_MS,
    refetchInterval: FIRES_AGAIN_MS,
  });
  useEffect(() => {
    if (map && fires.data) fill(map, "fires", toFeatures(fires.data));
  }, [map, fires.data]);

  const heat = useQuery({
    queryKey: ["heat-spots"],
    queryFn: loadFires,
    enabled: isClose,
    staleTime: FIRES_AGAIN_MS,
    refetchInterval: FIRES_AGAIN_MS,
  });
  useEffect(() => {
    if (!map || !heat.data) return;
    fill(
      map,
      "heat",
      heat.data.spots.map(([longitude, latitude, power]) => ({
        type: "Feature",
        properties: { heat: power },
        geometry: { type: "Point", coordinates: [longitude, latitude] },
      })),
    );
  }, [map, heat.data]);

  useEffect(() => {
    if (!map) return;
    fill(
      map,
      "closures",
      closures.map(({ name, lines }) => ({
        type: "Feature",
        properties: { name },
        geometry: { type: "MultiLineString", coordinates: lines },
      })),
    );
  }, [map, closures]);
}
