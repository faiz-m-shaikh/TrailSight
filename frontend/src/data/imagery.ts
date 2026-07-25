/** Aerial photographs published by national mapping agencies, sharper than any satellite picture. */

import { boundsAround, type Bounds, type Coordinates } from "@/core/geo";
import type { Picture } from "@/core/trail";
import { inUnitedStates } from "./safety";

export interface PhotoSource {
  id: string;
  credit: string;
  /** Tile address with {z}, {x} and {y}. */
  url: string;
  minZoom: number;
  maxZoom: number;
  bounds: Bounds;
}

const FRENCH_TILES =
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0" +
  "&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM" +
  "&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";
/** In parts, because one box around it would ask for half of Switzerland as well. */
const FRANCE = [
  [-5.2, 41.3, 7.1, 51.1], // most of it
  [7.1, 43.6, 7.75, 44.2], // the Riviera
  [7.1, 47.45, 8.3, 49.1], // Alsace
  [8.5, 41.3, 9.65, 43.1], // Corsica
];

/** Where areas overlap, the earlier one is tried first. */
export const PHOTO_SOURCES: PhotoSource[] = [
  {
    id: "usgs",
    credit: "USGS",
    url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
    minZoom: 12,
    maxZoom: 16,
    bounds: { west: -125, south: 24.4, east: -66.9, north: 49.4 },
  },
  ...FRANCE.map(([west, south, east, north], index): PhotoSource => ({
    id: `ign-france-${index}`,
    credit: "IGN France, BD ORTHO",
    url: FRENCH_TILES,
    minZoom: 12,
    maxZoom: 18,
    bounds: { west, south, east, north },
  })),
  {
    id: "basemap-at",
    credit: "basemap.at",
    url: "https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg",
    minZoom: 12,
    maxZoom: 18,
    bounds: { west: 9.5, south: 46.35, east: 17.2, north: 49.05 },
  },
  {
    id: "swisstopo",
    credit: "© swisstopo",
    url: "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg",
    minZoom: 12,
    maxZoom: 18,
    bounds: { west: 5.95, south: 45.8, east: 10.5, north: 47.81 },
  },
  {
    id: "ign-spain",
    credit: "PNOA, CC BY 4.0 scne.es",
    url:
      "https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0" +
      "&layer=OI.OrthoimageCoverage&style=default&format=image/jpeg" +
      "&tilematrixset=GoogleMapsCompatible&tilematrix={z}&tilerow={y}&tilecol={x}",
    minZoom: 12,
    maxZoom: 18,
    bounds: { west: -9.35, south: 35.9, east: 4.4, north: 43.8 },
  },
];

const covers = (
  { bounds: { west, south, east, north } }: PhotoSource,
  { latitude, longitude }: Coordinates,
) => longitude > west && longitude < east && latitude > south && latitude < north;

/** Whether a place has pictures sharp enough for a close look. */
export const hasAerialPhotos = (at: Coordinates): boolean =>
  PHOTO_SOURCES.some((source) => covers(source, at));

export const SATELLITE_CREDIT =
  "Sentinel-2 cloudless 2024 by EOX, contains modified Copernicus Sentinel data 2024";

/** Whose pictures the satellite map shows at a spot. */
export function imageryCredits(at: Coordinates, zoom: number): string[] {
  const sharp = PHOTO_SOURCES.filter(
    (source) => zoom >= source.minZoom - 1 && covers(source, at),
  ).map(({ credit }) => credit);
  return [...new Set(sharp), SATELLITE_CREDIT];
}

/** Panel and list sizes, in pixels. */
const FRAMES = { panel: [880, 520], row: [240, 240] } as const;

/** A place seen from above, for wherever nobody has published a photo with an open licence. */
export function seenFromAbove(at: Coordinates, frame: keyof typeof FRAMES = "panel"): Picture {
  const [width, height] = FRAMES[frame];
  const box = (metres: number) => {
    const { west, south, east, north } = boundsAround(at, metres);
    const middle = (south + north) / 2;
    const half = ((north - south) / 2) * (height / width);
    return [west, middle - half, east, middle + half].map((value) => value.toFixed(4)).join();
  };
  const title = "Seen from above";
  if (inUnitedStates(at)) {
    return {
      title,
      thumbnail: `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export?bbox=${box(1100)}&bboxSR=4326&imageSR=3857&size=${width},${height}&format=jpg&f=image`,
      author: "USGS The National Map",
      page: "https://www.usgs.gov/programs/national-geospatial-program/national-map",
      licence: "Public domain",
      licenceUrl: null,
    };
  }
  return {
    title,
    thumbnail: `https://tiles.maps.eox.at/wms?service=WMS&request=GetMap&version=1.1.1&layers=s2cloudless-2024&styles=&format=image/jpeg&srs=EPSG:4326&width=${width}&height=${height}&bbox=${box(4000)}`,
    author: SATELLITE_CREDIT,
    page: "https://cloudless.eox.at",
    licence: "CC BY-NC-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  };
}
