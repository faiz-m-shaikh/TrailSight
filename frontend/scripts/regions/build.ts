/**
 * Publishes lists that change about once a year, so that visitors do not each download the large
 * originals: Europe's avalanche and weather warning regions, and the snow stations of the United
 * States.
 * Run with `npm run regions`.
 */

import { writeFileSync } from "node:fs";

import { simplify, type Line, type Position } from "../../src/core/geo.ts";

const REGIONS_URL = "https://regions.avalanches.org/micro-regions.geojson";
const WARNINGS_URL =
  "https://gitlab.com/api/v4/projects/meteoalarm-pm-group%2Fdocuments/repository/files/" +
  "MeteoAlarm_Geocodes_2026_11_13.json/raw?ref=master";
const STATIONS_URL =
  "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/stations" +
  "?stationTriplets=*:*:SNTL&elements=SNWD&activeOnly=true";
/** Warnings are given for whole valleys or districts, so a border can be this far off. */
const [AVALANCHE_DETAIL_M, WEATHER_DETAIL_M] = [250, 1500];
const FOOT_M = 0.3048;

interface Region {
  properties: { id?: string; code?: string };
  geometry: { type: "Polygon"; coordinates: Line[] } | { type: "MultiPolygon"; coordinates: Line[][] }; // prettier-ignore
}
interface Station {
  stationTriplet: string;
  name: string;
  latitude: number;
  longitude: number;
  /** In feet. */
  elevation: number;
}

const load = async <T>(url: string): Promise<T> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered with ${response.status}`);
  return (await response.json()) as T;
};
const save = (name: string, rows: unknown[]) => {
  writeFileSync(`public/data/${name}.json`, JSON.stringify(rows));
  console.log(`${rows.length} rows in ${name}.json`);
};
const short = (line: Line, detail: number): Line =>
  simplify(line, detail).map(([x, y]): Position => [Number(x.toFixed(3)), Number(y.toFixed(3))]);

const toRow = (name: string, detail: number, { geometry }: Region) => {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const rings = polygons.map(([outer]) => short(outer, detail)).filter((ring) => ring.length > 3);
  return [name, rings];
};

const [avalanche, weather, stations] = await Promise.all([
  load<{ features: Region[] }>(REGIONS_URL),
  load<{ features: Region[] }>(WARNINGS_URL),
  load<Station[]>(STATIONS_URL),
]);
save(
  "avalanche-regions",
  avalanche.features.map((region) => toRow(region.properties.id!, AVALANCHE_DETAIL_M, region)),
);
save(
  "warning-regions",
  weather.features.map((region) => toRow(region.properties.code!, WEATHER_DETAIL_M, region)),
);
save(
  "snow-stations",
  stations.map(({ stationTriplet, name, latitude, longitude, elevation }) => [
    stationTriplet,
    name,
    Number(latitude.toFixed(4)),
    Number(longitude.toFixed(4)),
    Math.round(elevation * FOOT_M),
  ]),
);
