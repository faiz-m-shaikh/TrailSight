/** Official warnings of the weather services of the United States and Canada, and wildfires. */

import { z } from "zod";

import { distance, nearestOnLine, type Bounds, type Coordinates, type Line } from "@/core/geo";
import { queryLayer } from "./arcgis";
import { SourceError, getJson } from "./http";

const ALERTS_URL = "https://api.weather.gov/alerts/active";
const CANADA_ALERTS_URL = "https://api.weather.gc.ca/collections/weather-alerts/items";
export const FIRES_LAYER =
  "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/" +
  "WFIGS_Interagency_Perimeters_Current/FeatureServer/0";

/** The National Weather Service covers the states and territories, roughly inside these boxes. */
const US_REGIONS: Bounds[] = [
  { west: -125, south: 24.4, east: -66.9, north: 49.4 },
  { west: -180, south: 51, east: -129.9, north: 71.5 },
  { west: -160.6, south: 18.8, east: -154.7, north: 22.3 },
  { west: -67.4, south: 17.6, east: -64.5, north: 18.6 },
];

export const inUnitedStates = ({ latitude, longitude }: Coordinates) =>
  US_REGIONS.some(
    ({ west, south, east, north }) =>
      longitude >= west && longitude <= east && latitude >= south && latitude <= north,
  );

export interface Alert {
  id: string;
  event: string;
  severity: "Extreme" | "Severe" | "Moderate" | "Minor" | "Unknown";
  headline: string;
  description: string;
  instruction: string | null;
  starts: number | null;
  ends: number | null;
  sender: string;
}

const alertSchema = z.object({
  features: z.array(
    z.object({
      id: z.string(),
      properties: z.object({
        event: z.string(),
        severity: z.enum(["Extreme", "Severe", "Moderate", "Minor", "Unknown"]).catch("Unknown"),
        headline: z.string().nullish(),
        description: z.string().nullish(),
        instruction: z.string().nullish(),
        onset: z.string().nullish(),
        ends: z.string().nullish(),
        expires: z.string().nullish(),
        senderName: z.string().nullish(),
      }),
    }),
  ),
});

const canadianSchema = z.object({
  features: z.array(
    z.object({
      id: z.string(),
      properties: z.object({
        alert_type: z.string(),
        alert_name_en: z.string(),
        alert_text_en: z.string().nullish(),
        feature_name_en: z.string().nullish(),
        status_en: z.string().nullish(),
        validity_datetime: z.string().nullish(),
        event_end_datetime: z.string().nullish(),
      }),
    }),
  ),
});

/** Null where neither weather service covers the place. */
export async function fetchAlerts(at: Coordinates, signal?: AbortSignal): Promise<Alert[] | null> {
  // The boxes around the United States include parts of Canada, so the northern one is asked first.
  const isNorth = at.latitude > 41.6 && at.longitude > -141.1 && at.longitude < -52.5;
  const american = inUnitedStates(at) ? await fetchAmericanAlerts(at, signal) : null;
  if (american?.length || !isNorth) return american;
  const canadian = await fetchCanadianAlerts(at, signal);
  return canadian.length > 0 || at.latitude > 49 ? canadian : american;
}

async function fetchCanadianAlerts(at: Coordinates, signal?: AbortSignal): Promise<Alert[]> {
  const [x, y] = [at.longitude, at.latitude];
  const bbox = [x, y, x + 0.001, y + 0.001].map((value) => value.toFixed(4)).join();
  const url = `${CANADA_ALERTS_URL}?f=json&lang=en&bbox=${bbox}`;
  const { features } = await getJson(url, canadianSchema, {
    source: "Environment and Climate Change Canada", signal,
  }); // prettier-ignore
  return features
    .filter(({ properties }) => properties.status_en !== "ended")
    .map(({ id, properties: p }) => ({
      id,
      event: p.alert_name_en.replace(/^./, (first) => first.toUpperCase()),
      severity: p.alert_type === "warning" ? "Severe" : "Moderate",
      headline: p.alert_name_en,
      description: p.alert_text_en ?? "",
      instruction: null,
      starts: p.validity_datetime ? Date.parse(p.validity_datetime) : null,
      ends: p.event_end_datetime ? Date.parse(p.event_end_datetime) : null,
      sender: `Environment Canada${p.feature_name_en ? `, ${p.feature_name_en}` : ""}`,
    }));
}

async function fetchAmericanAlerts(at: Coordinates, signal?: AbortSignal): Promise<Alert[] | null> {
  const point = `${at.latitude.toFixed(4)},${at.longitude.toFixed(4)}`;
  let features;
  try {
    const options = { source: "The National Weather Service", signal };
    ({ features } = await getJson(`${ALERTS_URL}?point=${point}`, alertSchema, options));
  } catch (error) {
    // The boxes include parts of Canada and Mexico, where the service answers with an error.
    if (error instanceof SourceError && at.latitude > 41.6) return null;
    throw error;
  }
  const order = ["Extreme", "Severe", "Moderate", "Minor", "Unknown"];
  const time = (value?: string | null) => (value ? Date.parse(value) : null);
  return features
    .map(({ id, properties: p }) => ({
      id,
      event: p.event,
      severity: p.severity,
      headline: p.headline ?? p.event,
      description: p.description ?? "",
      instruction: p.instruction ?? null,
      starts: time(p.onset),
      ends: time(p.ends ?? p.expires),
      sender: p.senderName ?? "National Weather Service",
    }))
    .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}

export interface Fire {
  name: string;
  containedPercent: number | null;
  acres: number | null;
  updated: number | null;
  outline: Line[];
}

const fireSchema = z.object({
  poly_IncidentName: z.string().nullish(),
  attr_PercentContained: z.number().nullish(),
  poly_GISAcres: z.number().nullish(),
  poly_DateCurrent: z.number().nullish(),
});
/** Degrees, about 100 m, which is plenty to see where a fire is. */
const FIRE_DETAIL = 0.001;

export async function fetchFires(bounds: Bounds, signal?: AbortSignal): Promise<Fire[]> {
  const found = await queryLayer(FIRES_LAYER, fireSchema, {
    source: "The wildfire map",
    fields: Object.keys(fireSchema.shape),
    within: { bounds },
    detail: FIRE_DETAIL,
    signal,
  });
  return (
    found
      // Fully contained fires stay on the list for months.
      .filter(({ properties }) => (properties.attr_PercentContained ?? 0) < 100)
      .filter(({ outline }) => outline.length > 0)
      .map(({ properties, outline }) => ({
        name: properties.poly_IncidentName ?? "Unnamed fire",
        containedPercent: properties.attr_PercentContained ?? null,
        acres: properties.poly_GISAcres ?? null,
        updated: properties.poly_DateCurrent ?? null,
        outline,
      }))
  );
}

/** Distance in metres from a route to the edge of a fire. */
export function distanceToFire(route: Line, fire: Fire): number {
  const step = Math.max(1, Math.floor(route.length / 60));
  const samples = route.filter((_, index) => index % step === 0);
  return Math.min(
    ...samples.flatMap((point) =>
      fire.outline.map((line) =>
        line.length > 1 ? nearestOnLine(point, line).distance : distance(point, line[0]),
      ),
    ),
  );
}
