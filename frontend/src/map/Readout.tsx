"use client";

import type { Map as MapLibre } from "maplibre-gl";
import { X } from "lucide-react";
import { useEffect, useState } from "react";

import { auroraLevel, kpAt, scoreHour } from "@/core/aurora";
import type { Coordinates } from "@/core/geo";
import { SKIES, bortleClass } from "@/core/nightSky";
import { elevationOf, moonLight } from "@/core/sky";
import { usePick } from "@/state/app";
import { useSettings, type Units } from "@/state/settings";
import * as f from "@/ui/format";
import { useDarkness } from "@/ui/useHike";
import { smoothKp } from "./fieldRenderer";
import { useClock, useWeather } from "./WeatherProvider";
import type { WeatherContent } from "./weatherLayer";

/** The value of the shown weather at a clicked point. Follows the timeline while it plays. */
export function Readout({ map }: { map: MapLibre }) {
  const { probe, showsDarkSky } = usePick("probe", "showsDarkSky");
  const { content } = useWeather();
  const { time, live } = useClock();
  const units = useSettings((state) => state.units);
  if (!probe) return null;
  if (showsDarkSky) return <SkyReadout map={map} at={probe} />;
  if (!content) return null;
  const value = describe(content, probe, time, units);
  return (
    <Bubble
      map={map}
      at={probe}
      title={live ? "Now" : f.dayTime(time)}
      value={value?.main ?? "–"}
      detail={value?.detail ?? "Loading"}
    />
  );
}

function SkyReadout({ map, at }: { map: MapLibre; at: Coordinates }) {
  const { data, error } = useDarkness(at);
  const level = data === undefined ? null : bortleClass(data);
  return (
    <Bubble
      map={map}
      at={at}
      title={level ? SKIES[level].name : "Night sky"}
      value={level ? `Bortle ${level}` : "–"}
      detail={error?.message ?? (level ? SKIES[level].sight : "Loading")}
    />
  );
}

function Bubble({
  map,
  at,
  title,
  value,
  detail,
}: {
  map: MapLibre;
  at: Coordinates;
  title: string;
  value: string;
  detail: string;
}) {
  const { setProbe, openPlace, setWeather } = usePick("setProbe", "openPlace", "setWeather");
  const screen = useScreenPosition(map, at);
  if (!screen) return null;
  return (
    <div
      role="status"
      aria-label="Value at this point"
      className="absolute z-10 -translate-x-1/2 -translate-y-full pb-3"
      style={{ left: screen.x, top: screen.y }}
    >
      <div className="bg-paper shadow-float pop relative w-max max-w-60 min-w-44 rounded-2xl px-4 pt-3 pb-2.5">
        <button
          type="button"
          aria-label="Close"
          onClick={() => setProbe(null)}
          className="text-soft absolute top-2 right-2 p-1"
        >
          <X className="size-4" />
        </button>
        <p className="text-soft tabular pr-5 text-[13px]">{title}</p>
        <p className="tabular pr-5 text-[22px] leading-tight font-semibold">{value}</p>
        <p className="text-soft text-[13px] leading-snug">{detail}</p>
        <button
          type="button"
          className="mt-1.5 text-[14px] font-semibold underline"
          onClick={() => {
            // Also takes the light pollution off the map.
            setWeather(null);
            openPlace({ name: "This spot", region: "", kind: "point", ...at }, { fly: false });
          }}
        >
          Trails here
        </button>
      </div>
      <span className="bg-accent border-accentink absolute bottom-0 left-1/2 size-3.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2" />
    </div>
  );
}

function useScreenPosition(map: MapLibre, at: Coordinates) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const update = () => {
      const { x, y } = map.project([at.longitude, at.latitude]);
      setPosition({ x, y });
    };
    update();
    map.on("move", update);
    return () => {
      map.off("move", update);
    };
  }, [map, at]);
  return position;
}

function describe(
  { view, field, aurora }: WeatherContent,
  at: Coordinates,
  time: number,
  units: Units,
): { main: string; detail: string } | null {
  const values = field?.read(time, at.longitude, at.latitude);
  if (!values) return null;
  const [first, second] = values;
  switch (view.id) {
    case "rain": {
      const isSnow = second > 0.5;
      const name = isSnow ? "snow" : "rain";
      if (first < 0.08) return { main: "Dry", detail: "No rain or snow" };
      const strength =
        first < 1 ? "Light" : first < 4 ? "Moderate" : first < 10 ? "Heavy" : "Very heavy";
      return { main: `${f.rain(first, units)} per hour`, detail: `${strength} ${name}` };
    }
    case "temperature":
      return {
        main: `${f.temperature(first, units)}${units === "metric" ? "C" : "F"}`,
        detail: "Air temperature",
      };
    case "wind": {
      const from = f.compass((Math.atan2(-first, -second) * 180) / Math.PI);
      return { main: f.speed(Math.hypot(first, second), units), detail: `Wind from the ${from}` };
    }
    case "snow":
      return first < 1
        ? { main: "No snow", detail: "Bare ground" }
        : { main: f.depth(first, units), detail: "Snow on the ground" };
    case "aurora": {
      if (!aurora) return null;
      const kp = [{ time: time - 1, kp: smoothKp(aurora.kp, time), predicted: true }];
      const hour = scoreHour(
        at,
        {
          time,
          sun: elevationOf("Sun", at, time),
          moon: elevationOf("Moon", at, time),
          moonLit: moonLight(time).lit,
          cloud: first,
        },
        kpAt(kp, time) === null ? aurora.kp : kp,
        aurora.ovation,
      );
      if (!hour) return null;
      const reason =
        hour.sun > -6
          ? "Too light to see it"
          : `${Math.round(first)}% cloud, Kp ${kp[0].kp.toFixed(1)}`;
      return { main: `${auroraLevel(hour.index)} (${hour.index}/100)`, detail: reason };
    }
  }
}
