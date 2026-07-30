"use client";

import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { HOUR_MS } from "@/core/weather";
import { fetchKp, fetchOvation } from "@/data/spaceWeather";
import { useApp } from "@/state/app";
import { Clock, type ClockState } from "./clock";
import { loadFields } from "./fieldFrames";
import { loadRadar } from "./observed";
import { VIEWS } from "./views";
import type { ShownSource, WeatherContent } from "./weatherLayer";

const MINUTE = 60_000;
/** The timeline when nothing is loaded yet. */
const DEFAULT_PAST_MS = 3 * HOUR_MS;
const FUTURE_MS = 72 * HOUR_MS;

interface WeatherState {
  clock: Clock;
  content: WeatherContent | null;
  loading: boolean;
  problem: string | null;
  shownSource: ShownSource;
  setShownSource: (source: ShownSource) => void;
}

const WeatherContext = createContext<WeatherState | null>(null);

/** Loads the data behind the chosen weather view and runs the shared clock. */
export function WeatherProvider({ children }: { children: ReactNode }) {
  const viewId = useApp((state) => state.weather);
  const view = viewId && VIEWS[viewId];
  const [clock] = useState(() => {
    const now = Date.now();
    return new Clock(now, { start: now - DEFAULT_PAST_MS, end: now + FUTURE_MS });
  });
  const [shownSource, setShown] = useState<ShownSource>(null);
  const setShownSource = useCallback((source: ShownSource) => setShown(source), []);

  const fields = useQuery({
    queryKey: ["fields"],
    queryFn: ({ signal }) => loadFields(signal),
    enabled: view !== null,
    staleTime: 60 * MINUTE,
    refetchInterval: 60 * MINUTE,
    // Frames hold decoded images, which must not be thrown away and loaded again.
    structuralSharing: false,
    gcTime: Infinity,
  });
  const observedId = view?.observed ?? null;
  const observed = useQuery({
    queryKey: ["observed", observedId],
    queryFn: ({ signal }) => loadRadar(Date.now(), signal),
    enabled: observedId !== null,
    staleTime: 10 * MINUTE,
    refetchInterval: 10 * MINUTE,
  });
  const isAurora = viewId === "aurora";
  const kp = useKp(isAurora);
  const ovation = useOvation(isAurora);

  const content = useMemo<WeatherContent | null>(() => {
    if (!view) return null;
    return {
      view,
      field: fields.data?.get(view.field) ?? null,
      steering: ((view.drifts || view.id === "snow") && fields.data?.get("steering")) || null,
      snowfall: (view.id === "snow" && fields.data?.get("precipitation")) || null,
      observed: (observedId && observed.data) || null,
      aurora: isAurora && kp.data ? { kp: kp.data, ovation: ovation.data ?? null } : null,
    };
  }, [view, fields.data, observedId, observed.data, isAurora, kp.data, ovation.data]);

  useClockRange(clock, content);
  useClockTicks(clock);

  const problem = fields.error?.message ?? (isAurora ? (kp.error?.message ?? null) : null);
  const value = useMemo(
    () => ({
      clock,
      content: isAurora && !content?.aurora ? null : content,
      loading: view !== null && (fields.isPending || (isAurora && kp.isPending)),
      problem: view ? problem : null,
      shownSource,
      setShownSource,
    }),
    [
      clock,
      content,
      isAurora,
      view,
      fields.isPending,
      kp.isPending,
      problem,
      shownSource,
      setShownSource,
    ],
  );
  return <WeatherContext value={value}>{children}</WeatherContext>;
}

export function useWeather(): WeatherState {
  const state = useContext(WeatherContext);
  if (!state) throw new Error("useWeather needs a WeatherProvider");
  return state;
}

export function useClock(): ClockState {
  const { clock } = useWeather();
  return useSyncExternalStore(clock.subscribe, clock.getState, clock.getState);
}

export function useKp(enabled = true) {
  return useQuery({
    queryKey: ["kp"],
    queryFn: ({ signal }) => fetchKp(signal),
    enabled,
    staleTime: 15 * MINUTE,
    refetchInterval: 15 * MINUTE,
  });
}

export function useOvation(enabled = true) {
  return useQuery({
    queryKey: ["ovation"],
    queryFn: ({ signal }) => fetchOvation(signal),
    enabled,
    staleTime: 10 * MINUTE,
    refetchInterval: 10 * MINUTE,
  });
}

/** The timeline spans exactly what the view can show. */
function useClockRange(clock: Clock, content: WeatherContent | null): void {
  useEffect(() => {
    if (!content) {
      clock.pause();
      clock.goLive(Date.now());
      return;
    }
    const now = Date.now();
    const { field, observed, view } = content;
    // A daily picture is not a time series, so it does not stretch the timeline.
    const observedStart = observed && observed.frames.length > 1 ? observed.frames[0].time : now;
    const start = view.id === "aurora" ? now : Math.min(observedStart, field?.start ?? now);
    clock.setRange({ start, end: field?.end ?? now + FUTURE_MS });
  }, [clock, content]);
}

function useClockTicks(clock: Clock): void {
  useEffect(() => {
    let previous = performance.now();
    let frame = 0;
    const step = (timestamp: number) => {
      clock.tick(timestamp - previous, Date.now());
      previous = timestamp;
      frame = requestAnimationFrame(step);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (clock.getState().playing) {
        previous = performance.now();
        frame = requestAnimationFrame(step);
      }
    };
    let wasPlaying = false;
    const unsubscribe = clock.subscribe(() => {
      const { playing } = clock.getState();
      if (playing !== wasPlaying) {
        wasPlaying = playing;
        update();
      }
    });
    const minute = setInterval(() => clock.setNow(Date.now()), MINUTE);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      clearInterval(minute);
    };
  }, [clock]);
}
