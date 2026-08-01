"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { airCategory } from "@/core/air";
import { closureOf, type WayKind } from "@/core/closures";
import {
  boundsAround, boundsOf, nearestOnLine, padBounds, toPosition, type Coordinates, type Line,
} from "@/core/geo"; // prettier-ignore
import { measureClimb, wholeWalk, type ProfilePoint } from "@/core/hike";
import { WORTHWHILE_RISE_M, onSummit, type Level } from "@/core/levels";
import { groundOn } from "@/core/ground";
import { isUrgent } from "@/core/parks";
import { makePlan } from "@/core/plan";
import { isWholeHike, mainRoute, shapeOf, type Trail } from "@/core/trail";
import { worstOf } from "@/core/weather";
import { fetchAirQuality, fetchForecasts, fetchGround } from "@/data/openMeteo";
import { fetchRoads, fetchTrailArea, fetchTrailDetails, type Facility } from "@/data/overpass";
import { fetchAirNow } from "@/data/airNow";
import { fetchAvalanche } from "@/data/avalanche";
import { fetchDarkness } from "@/data/darkness";
import { fetchDisasters } from "@/data/disasters";
import { fetchEuropeanWarnings, fetchHeat } from "@/data/hazards";
import { fetchNations } from "@/data/land";
import { fetchOfficialForecast, withOfficialWind } from "@/data/officialForecast";
import { fetchRiver } from "@/data/rivers";
import { distanceToFire, fetchAlerts, fetchFires, inUnitedStates } from "@/data/safety";
import { fetchSnowStation } from "@/data/snow";
import { fetchNearby } from "@/data/nearby";
import { fetchPark } from "@/data/parks";
import { surveyRoute } from "@/data/survey";
import { fetchElevations } from "@/data/terrain";
import { fetchPhotos, fetchSights } from "@/data/wiki";
import { usePick, type Closure } from "@/state/app";
import { useSettings } from "@/state/settings";
import { areaKey } from "./openTrail";
import { useNow } from "./useNow";

const MINUTE = 60_000;
/** For whatever changes during a day: a page that stays open keeps asking for the latest. */
const live = (minutes: number) => ({
  staleTime: minutes * MINUTE,
  refetchInterval: minutes * MINUTE,
});
/** One shared list, because a new one each time would look like a change. */
const NO_FACILITIES: Facility[] = [];
const FORECAST_AGAIN_MS = 2000;
const FIRE_REACH_M = 25_000;
/** Worth a short walk from the trail. Everything else only counts when it is beside it. */
const FAR_REACHING = new Set<Facility["kind"]>([
  "parking",
  "trailhead",
  "campsite",
  "shelter",
  "toilets",
  "lake",
]);
/** A place as a very short line, for questions that are asked about routes. */
export const spotAt = ({ longitude, latitude }: Coordinates): Line => [
  [longitude, latitude],
  [longitude + 0.0005, latitude],
];

const round = ({ latitude, longitude }: Coordinates) => [latitude.toFixed(2), longitude.toFixed(2)];

export const useForecast = (at: Coordinates | null) =>
  useQuery({
    queryKey: ["forecast", at && round(at)],
    queryFn: async ({ signal }) => (await fetchForecasts([at!], signal))[0],
    enabled: at !== null,
    ...live(15),
  });

/** Light pollution, which changes over years rather than days. */
export const useDarkness = (at: Coordinates) =>
  useQuery({
    queryKey: ["darkness", at.latitude.toFixed(2), at.longitude.toFixed(2)],
    queryFn: () => fetchDarkness(at),
    staleTime: Infinity,
  });

export const useTrailArea = (at: Coordinates | null) =>
  useQuery({
    queryKey: at ? areaKey(at) : ["area"],
    queryFn: ({ signal }) => fetchTrailArea(at!, signal),
    enabled: at !== null,
    staleTime: Infinity,
  });

export const usePark = (at: Coordinates) =>
  useQuery({
    queryKey: ["park", round(at)],
    queryFn: ({ signal }) => fetchPark(at, signal),
    enabled: inUnitedStates(at),
    ...live(60),
  });

export const useAlerts = (at: Coordinates) =>
  useQuery({
    queryKey: ["alerts", round(at)],
    queryFn: ({ signal }) => fetchAlerts(at, signal),
    ...live(5),
  });

export const useAvalanche = (at: Coordinates) =>
  useQuery({
    queryKey: ["avalanche", round(at)],
    queryFn: ({ signal }) => fetchAvalanche(at, signal),
    ...live(60),
  });

/** The official index in the United States, and the European model everywhere else. */
export const useAir = (at: Coordinates) =>
  useQuery({
    queryKey: ["air", round(at)],
    queryFn: async ({ signal }) => {
      const category = await fetchAirNow(at, spotAt(at), Date.now(), signal).catch(() => null);
      if (category) return { category, isOfficial: true };
      const { hours } = await fetchAirQuality(at, signal);
      const aqi = hours.find(({ time }) => time > Date.now())?.aqi ?? null;
      return aqi === null ? null : { category: airCategory(aqi), isOfficial: false };
    },
    ...live(30),
  });

const HEAT_REACH_M = 15_000;

/** Warnings of the European services, where neither the American nor the Canadian one is in charge. */
export const useEuropeanWarnings = (at: Coordinates, isNeeded: boolean) =>
  useQuery({
    queryKey: ["european-warnings", round(at)],
    queryFn: () => fetchEuropeanWarnings(at),
    enabled: isNeeded,
    ...live(15),
  });

export const useDisasters = (at: Coordinates) =>
  useQuery({
    queryKey: ["disasters", round(at)],
    queryFn: ({ signal }) => fetchDisasters(at, signal),
    ...live(30),
  });

/** Fires seen from space. In the United States crews map them, which says more. */
export const useHeat = (at: Coordinates) =>
  useQuery({
    queryKey: ["heat", round(at)],
    queryFn: () => fetchHeat(at, HEAT_REACH_M),
    enabled: !inUnitedStates(at),
    ...live(30),
  });

/** Roads and trails around a park that its notices call closed. */
export function useClosures(at: Coordinates, trails: Trail[]) {
  const { data: park } = usePark(at);
  const alerts = useMemo(() => (park?.alerts ?? []).filter(isUrgent), [park]);
  const roads = useQuery({
    queryKey: ["roads", round(at)],
    queryFn: ({ signal }) => fetchRoads(at, signal),
    enabled: alerts.length > 0,
    staleTime: Infinity,
  });
  return useMemo((): Closure[] => {
    const closed = new Map<string, Line[]>();
    const mark = (ways: { name: string; lines: Line[] }[], kind: WayKind) => {
      for (const { name, lines } of ways) {
        if (closureOf(name, alerts, kind)) closed.set(name, [...(closed.get(name) ?? []), ...lines]); // prettier-ignore
      }
    };
    mark(trails, "trail");
    mark(roads.data ?? [], "road");
    return [...closed].map(([name, lines]) => ({ name, lines }));
  }, [trails, roads.data, alerts]);
}

export const useRiver = (at: Coordinates) =>
  useQuery({
    queryKey: ["river", round(at)],
    queryFn: ({ signal }) => fetchRiver(at, signal),
    enabled: inUnitedStates(at),
    ...live(30),
  });

export const useSnowStation = (at: Coordinates, elevation: number | null) =>
  useQuery({
    queryKey: ["snow-station", round(at), elevation && Math.round(elevation / 100)],
    queryFn: ({ signal }) => fetchSnowStation(at, elevation!, Date.now(), signal),
    enabled: inUnitedStates(at) && elevation !== null,
    ...live(60),
  });

export const useLand = (at: Coordinates, line: Line) =>
  useQuery({
    queryKey: ["land", round(at), line.length],
    queryFn: ({ signal }) => fetchNations(at, line, signal),
    staleTime: Infinity,
  });

export const useOfficialForecast = (at: Coordinates | null) =>
  useQuery({
    queryKey: ["official-forecast", at && round(at)],
    queryFn: ({ signal }) => fetchOfficialForecast(at!, signal),
    enabled: at !== null && inUnitedStates(at),
    ...live(15),
  });

export const useFires = (at: Coordinates, line: Line) =>
  useQuery({
    queryKey: ["fires", round(at), line.length],
    queryFn: async ({ signal }) => {
      const found = await fetchFires(padBounds(boundsOf([line]), FIRE_REACH_M), signal);
      return found
        .map((fire) => ({ fire, distance: distanceToFire(line, fire) }))
        .sort((a, b) => a.distance - b.distance);
    },
    enabled: inUnitedStates(at),
    ...live(30),
  });

export const usePhotos = (name: string | null, at: Coordinates) =>
  useQuery({
    queryKey: ["photos", name, round(at)],
    queryFn: ({ signal }) => fetchPhotos(name, at, signal),
    staleTime: Infinity,
  });

export const useSights = (at: Coordinates | null) =>
  useQuery({
    queryKey: ["sights", at && round(at)],
    queryFn: ({ signal }) => fetchSights(at!, signal),
    enabled: at !== null,
    staleTime: Infinity,
  });

/** Parking, beds and supplies around a place. */
export function useNearby(at: Coordinates) {
  const park = usePark(at);
  return useQuery({
    queryKey: ["nearby", at.latitude.toFixed(3), at.longitude.toFixed(3)],
    queryFn: ({ signal }) => fetchNearby(at, park.data ?? null, signal),
    // The lots of the park belong to the answer.
    enabled: !park.isLoading,
    staleTime: Infinity,
  });
}

/** The lowest point, the one halfway up, and the highest. */
function heightsOf(
  points: ProfilePoint[],
): [low: ProfilePoint, middle: ProfilePoint, high: ProfilePoint] {
  const low = points.reduce((a, b) => (b.elevation < a.elevation ? b : a));
  const high = points.reduce((a, b) => (b.elevation > a.elevation ? b : a));
  const half = (low.elevation + high.elevation) / 2;
  const middle = points.reduce((a, b) =>
    Math.abs(b.elevation - half) < Math.abs(a.elevation - half) ? b : a,
  );
  return [low, middle, high];
}

const AROUND_M = 4000;
const DIRECTIONS = 12;

/** Low, middle and high ground at a place, such as a mountain that was searched for. */
export const useLevels = (place: Coordinates) =>
  useQuery({
    queryKey: ["levels", round(place)],
    queryFn: async ({ signal }): Promise<Level[]> => {
      const { west, east, north, south } = boundsAround(place, AROUND_M);
      const spots = Array.from({ length: DIRECTIONS }, (_, index): Coordinates => {
        const angle = (index / DIRECTIONS) * 2 * Math.PI;
        return {
          longitude: place.longitude + (Math.cos(angle) * (east - west)) / 2,
          latitude: place.latitude + (Math.sin(angle) * (north - south)) / 2,
        };
      });
      const all = [place, ...spots];
      const heights = await fetchElevations(all.map(toPosition));
      const [low, high] = [Math.min(...heights), Math.max(...heights)];
      if (high - low < WORTHWHILE_RISE_M) return [];
      const isSummit = high === heights[0];
      const top = all[heights.indexOf(high)];
      const elevations = [high, (low + high) / 2, low];
      const forecasts = await fetchForecasts(
        elevations.map((elevation) => ({ ...top, elevation })),
        signal,
      );
      forecasts[0] = await withOfficialWind(forecasts[0], top, signal);
      const names = [isSummit ? "Summit" : "Highest around", "Middle", isSummit ? "Base" : "Lowest around"]; // prettier-ignore
      return forecasts.map((forecast, index) => ({
        name: names[index],
        isSummit: index === 0,
        elevation: elevations[index],
        forecast,
      }));
    },
    ...live(15),
  });

/** Everything known about the open trail. Each part loads, and can fail, on its own. */
export function useHike(opened: Trail) {
  const details = useQuery({
    queryKey: ["details", opened.id],
    queryFn: ({ signal }) => fetchTrailDetails(opened, signal),
    staleTime: Infinity,
  });
  const trail = details.data?.trail ?? opened;
  const mapped = useMemo(() => mainRoute(trail), [trail]);
  const shape = shapeOf(opened, mapped);

  const survey = useQuery({
    queryKey: ["survey", trail.id, trail.length],
    queryFn: () => surveyRoute(mapped, isWholeHike(opened)),
    staleTime: Infinity,
  });
  const route = survey.data?.route ?? mapped;
  const profile = { ...survey, data: survey.data?.profile };
  const walk = useMemo(() => profile.data && wholeWalk(profile.data, shape), [profile.data, shape]);

  const weather = useQuery({
    queryKey: ["route-weather", trail.id, trail.length],
    queryFn: async ({ signal }) => {
      const points = profile.data!;
      const [low, middle, high] = heightsOf(points);
      const last = points[points.length - 1];
      const asked = [...new Set([points[0], high, last, middle, low])];
      const forecasts = await fetchForecasts(
        asked.map(({ position, elevation }) => ({
          longitude: position[0], latitude: position[1], elevation,
        })), // prettier-ignore
        signal,
      );
      const [longitude, latitude] = high.position;
      const highest = asked.indexOf(high);
      forecasts[highest] = await withOfficialWind(
        forecasts[highest],
        { latitude, longitude },
        signal,
      );
      const at = (point: ProfilePoint) => forecasts[asked.indexOf(point)];
      const isWorthwhile = high.elevation - low.elevation > WORTHWHILE_RISE_M;
      // Walks down from a rim start at the top, where there is no summit to be blown off.
      const isSummit = isWorthwhile && high !== points[0];
      const [top, bottom] = isSummit ? ["Summit", "Base"] : ["Top", "Bottom"];
      const levels: Level[] = !isWorthwhile
        ? []
        : [
            { name: top, isSummit, elevation: high.elevation, forecast: at(high) },
            { name: "Middle", isSummit: false, elevation: middle.elevation, forecast: at(middle) },
            { name: bottom, isSummit: false, elevation: low.elevation, forecast: at(low) },
          ];
      // The start, the high point and the far end. Models are too coarse for more to help.
      const along = [...new Set([points[0], high, last])].map((point) => ({
        along: point.along,
        forecast: point === high && isSummit ? onSummit(at(point)) : at(point),
      }));
      return { along, levels };
    },
    enabled: Boolean(profile.data),
    // Now and then the service hangs for a moment.
    retry: 2,
    retryDelay: FORECAST_AGAIN_MS,
    ...live(15),
  });

  const along = weather.data?.along;

  // The search covers a box, of which only what lies along this route matters.
  const nearby = details.data?.facilities ?? NO_FACILITIES;
  const facilities = useMemo(
    () =>
      nearby.filter(
        ({ kind, position }) =>
          nearestOnLine(position, route).distance < (FAR_REACHING.has(kind) ? 900 : 250),
      ),
    [nearby, route],
  );

  const now = useNow();
  const { day, start } = usePick("day", "start");
  const pace = useSettings((state) => state.pace);
  const plans = useMemo(() => {
    if (!walk || !along) return null;
    const total = walk[walk.length - 1].along;
    // On the way back the same places come up again.
    const points = along.flatMap((point) =>
      shape === "return" ? [point, { ...point, along: total - point.along }] : [point],
    );
    const worst = worstOf(along.map((point) => point.forecast.hours));
    return along[0].forecast.days.map(
      (date, index) =>
      makePlan({
        profile: walk, pace, points, worst, day: date,
        start: index === day ? start : null, now,
      }), // prettier-ignore
    );
  }, [walk, along, shape, pace, day, start, now]);

  const at = { longitude: route[0][0], latitude: route[0][1] };
  const fires = useFires(at, route);

  return {
    trail, route, shape, total: walk?.at(-1)?.along ?? null, at, details, profile, weather, along, forecast: along?.[0].forecast, fires,
    climb: walk ? measureClimb(walk) : null,
    plans,
    isRemote: survey.data?.isRemote ?? false,
    facilities,
  }; // prettier-ignore
}

export type Hike = ReturnType<typeof useHike>;

/** The likely state of the ground when someone sets off on a day. */
export function useGround({ trail, profile, plans, along }: Hike, day: number) {
  const series = useQuery({
    queryKey: ["ground", trail.id, trail.length],
    queryFn: ({ signal }) => {
      const points = profile.data!;
      const [low, high] = [
        points.reduce((a, b) => (b.elevation < a.elevation ? b : a)),
        points.reduce((a, b) => (b.elevation > a.elevation ? b : a)),
      ];
      return fetchGround(
        [low, high].map(({ position: [longitude, latitude], elevation }) => ({
          longitude,
          latitude,
          elevation,
        })),
        signal,
      );
    },
    enabled: Boolean(profile.data),
    ...live(60),
  });
  const date = along?.[0].forecast.days[day];
  const morning = plans?.[day]?.start ?? date?.sunrise ?? null;
  const data = useMemo(
    () => (series.data && morning ? groundOn(series.data, morning) : null),
    [series.data, morning],
  );
  return { data, isPending: series.isPending && !series.isError };
}
