"use client";

import { Box, LocateFixed, Minus, Pause, Play, Plus, Route, X } from "lucide-react";
import { useState } from "react";

import { formatCoordinates } from "@/core/geo";
import { HOUR_MS } from "@/core/weather";
import { VIEWS, rampRange, type Ramp } from "@/map/views";
import { useClock, useWeather } from "@/map/WeatherProvider";
import { imageryCredits } from "@/data/imagery";
import { useApp, usePick, type Basemap } from "@/state/app";
import { useTour } from "@/state/tour";
import { siteUrl } from "@/data/site";
import { isRaised } from "@/map/camera";
import { WEATHER_ZOOM } from "@/map/style";
import { useRoute } from "@/state/route";
import { useSettings } from "@/state/settings";
import { LayersMenu } from "./LayersMenu";
import { useNow } from "./useNow";
import * as f from "./format";

const LOOKS: Record<Basemap, string> = { map: "Map", satellite: "Satellite" };

/** Both looks side by side, each as a picture of itself. */
export function BasemapSwitch({ theme }: { theme: "light" | "dark" }) {
  const basemap = useApp((state) => state.basemap);
  const setBasemap = useApp((state) => state.setBasemap);
  return (
    <div
      role="group"
      aria-label="Look of the map"
      className="bg-paper shadow-float flex gap-1 rounded-[22px] p-1.5"
    >
      {(Object.keys(LOOKS) as Basemap[]).map((id) => {
        const picture = id === "map" && theme === "dark" ? "map-dark" : id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={basemap === id}
            onClick={() => setBasemap(id)}
            className="group text-soft aria-pressed:text-ink flex w-[64px] flex-col items-center gap-1 text-[12px] font-semibold max-md:w-[56px]"
          >
            <span
              className="group-aria-pressed:ring-accent ring-line block h-11 w-full rounded-2xl bg-cover bg-center ring-1 transition-shadow duration-300 ring-inset group-aria-pressed:ring-[3px] max-md:h-9"
              style={{ backgroundImage: `url(${siteUrl(`look/${picture}.webp`)})` }}
            />
            {LOOKS[id]}
          </button>
        );
      })}
    </div>
  );
}

export function MapTools() {
  const { dimension, setDimension, moveCamera, openPlace, notify } = usePick(
    "dimension", "setDimension", "moveCamera", "openPlace", "notify",
  ); // prettier-ignore
  const startRoute = useRoute((state) => state.start);
  const [locating, setLocating] = useState(false);
  // The browser asks for permission here and nowhere else.
  const locate = () => {
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        setLocating(false);
        openPlace({
          name: "My location",
          region: formatCoordinates({ latitude, longitude }),
          kind: "point",
          latitude,
          longitude,
        });
      },
      () => {
        setLocating(false);
        notify("Your location is not available");
      },
      { timeout: 10_000 },
    );
  };
  const zoom = (step: number) => {
    const { camera } = useApp.getState();
    moveCamera({ to: { zoom: Math.max(camera.zoom + step, 0) } });
  };
  const round = "bg-paper shadow-float hover:bg-wash aria-pressed:bg-accent aria-pressed:text-accentink grid size-12 place-items-center rounded-full"; // prettier-ignore
  const icon = "hover:bg-wash grid size-11 place-items-center";
  return (
    <div className="flex flex-col items-end gap-2">
      <LayersMenu />
      <button
        type="button"
        aria-label="Create a route"
        title="Create a route"
        onClick={() => startRoute()}
        className={round}
      >
        <Route className="size-5" />
      </button>
      <div className="bg-paper shadow-float flex flex-col overflow-hidden rounded-3xl">
        <button
          type="button"
          aria-label="Zoom in"
          className={`${icon} max-md:hidden`}
          onClick={() => zoom(1)}
        >
          <Plus className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          className={`${icon} max-md:hidden`}
          onClick={() => zoom(-1)}
        >
          <Minus className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Show my location"
          title="Show my location"
          className={icon}
          onClick={locate}
        >
          <LocateFixed className={`size-5 ${locating ? "text-link animate-pulse" : ""}`} />
        </button>
        <button
          type="button"
          aria-label="Tilt the map"
          aria-pressed={dimension === "3d"}
          title="Tilt the map"
          onClick={() => {
            setDimension(dimension === "3d" ? "2d" : "3d");
            if (dimension === "2d" && !isRaised(useApp.getState().camera)) {
              notify("Zoom in to see the land in 3D");
            }
          }}
          className={`${icon} aria-pressed:bg-accent aria-pressed:text-accentink`}
        >
          <Box className="size-5" />
        </button>
      </div>
    </div>
  );
}

export function Timeline() {
  const { clock, content, loading, problem, shownSource } = useWeather();
  const { time, live, playing, waiting, range } = useClock();
  const weather = useApp((state) => state.weather);
  const setWeather = useApp((state) => state.setWeather);
  const probe = useApp((state) => state.probe);
  const isTooClose = useApp((state) => state.camera.zoom > WEATHER_ZOOM + 1);
  const now = useNow();
  if (!weather) return null;
  const place = (moment: number) => ((moment - range.start) / (range.end - range.start)) * 100;
  const days: number[] = [];
  const midnight = new Date(range.start);
  for (
    midnight.setHours(24, 0, 0, 0);
    midnight.getTime() < range.end;
    midnight.setDate(midnight.getDate() + 1)
  )
    days.push(midnight.getTime());
  const status =
    problem ??
    (isTooClose
      ? "Zoom out to see the weather map"
      : loading
        ? "Loading weather"
        : waiting
          ? "Loading the next hours"
          : !probe
            ? "Tap the map to read the exact value"
            : shownSource === "observed"
              ? `Observed: ${content?.observed?.source}`
              : "Forecast: NOAA GFS model");
  return (
    <section
      aria-label="Timeline"
      className="bg-paper shadow-float rise rounded-3xl px-4 pt-3 pb-1.5"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={!content}
          onClick={() => (playing ? clock.pause() : clock.play(now))}
          className="bg-accent text-accentink grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-50"
        >
          {playing ? (
            <Pause className="size-5" fill="currentColor" />
          ) : (
            <Play className="ml-0.5 size-5" fill="currentColor" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="tabular text-[17px] leading-tight font-semibold">
            {VIEWS[weather].name}, {live ? "now" : f.dayTime(time)}
          </p>
          <p role="status" className="text-soft truncate text-[13px]">
            {status}
          </p>
        </div>
        <Legend ramp={VIEWS[weather].ramp} />
        {!live && (
          <button
            type="button"
            onClick={() => clock.goLive(now)}
            className="bg-wash min-h-9 rounded-full px-4 text-[14px] font-semibold"
          >
            Now
          </button>
        )}
        <button
          type="button"
          aria-label={`Hide ${VIEWS[weather].name.toLowerCase()}`}
          onClick={() => setWeather(null)}
          className="hover:bg-wash -mr-2 grid size-10 shrink-0 place-items-center rounded-full"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="relative mt-2 h-10">
        <div className="bg-line absolute inset-x-0 top-2.5 h-1.5 overflow-hidden rounded-full">
          <span
            className="bg-accent absolute inset-y-0 left-0"
            style={{ width: `${Math.max(place(time), 0)}%` }}
          />
        </div>
        <span
          aria-hidden="true"
          className="bg-ink absolute top-1.5 h-3.5 w-0.5 rounded-full"
          style={{ left: `${Math.max(place(Math.min(now, range.end)), 0)}%` }}
        />
        {days.map((day) => (
          <span
            key={day}
            className="border-line text-soft absolute top-5 border-l pt-1 pl-1.5 text-[12px] leading-none"
            style={{ left: `${place(day)}%` }}
          >
            {new Date(day).toLocaleDateString("en", { weekday: "short" })}
          </span>
        ))}
        <input
          type="range"
          aria-label="Time shown on the map"
          aria-valuetext={f.dayTime(time)}
          min={range.start}
          max={range.end}
          step={HOUR_MS / 4}
          value={time}
          onChange={(event) => clock.seek(Number(event.target.value))}
          className="timeline absolute inset-x-0 top-0 h-6 w-full"
        />
      </div>
    </section>
  );
}

/** The ends of the scale in the units someone uses. */
const IMPERIAL: Record<string, [unit: string, convert: (value: number) => number]> = {
  "°C": ["°F", (celsius) => celsius * 1.8 + 32],
  "km/h": ["mph", (kmh) => kmh / 1.609],
  "mm/h": ["in/h", (mm) => mm / 25.4],
  cm: ["in", (cm) => cm / 2.54],
};

function Legend({ ramp }: { ramp: Ramp }) {
  const units = useSettings((state) => state.units);
  const [low, high] = rampRange(ramp);
  const [unit, convert] = (units === "imperial" && IMPERIAL[ramp.unit]) || [ramp.unit, (v: number) => v]; // prettier-ignore
  const label = (value: number) => {
    const shown = convert(value);
    return Math.abs(shown) < 2 && shown !== 0 ? shown.toFixed(1) : String(Math.round(shown));
  };
  const stops = ramp.stops
    .map(([value, color]) => `${color} ${((value - low) / (high - low)) * 100}%`)
    .join(",");
  return (
    <div
      role="img"
      className="tabular text-soft hidden w-32 text-[12px] sm:block"
      aria-label={`Scale from ${label(low)} to ${label(high)} ${unit}`}
    >
      <div
        className="h-2 rounded-full bg-[#1a2632]"
        style={{ backgroundImage: `linear-gradient(to right, ${stops})` }}
      />
      <div className="mt-0.5 flex justify-between">
        <span>{label(low)}</span>
        <span>
          {label(high)} {unit}
        </span>
      </div>
    </div>
  );
}

const PREVIEW_ZOOM = 14;

/** Whose map and pictures are on the screen right now. Their licences ask for this on the map. */
export function MapCredit() {
  const { setTab, basemap, camera, showsDarkSky } = usePick("setTab", "basemap", "camera", "showsDarkSky"); // prettier-ignore
  // The preview shows the trail itself, wherever the map was before.
  const start = useTour((state) => state.tour?.line[0]);
  const at = start ? { longitude: start[0], latitude: start[1] } : camera;
  const link = (text: string, href: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="hover:underline">
      {text}
    </a>
  );
  return (
    <p className="text-ink/80 max-w-xl rounded-xl bg-[color-mix(in_srgb,var(--color-paper)_75%,transparent)] px-2.5 py-0.5 text-right text-[11px] leading-snug max-md:text-[10px]">
      {link("© OpenMapTiles", "https://openmaptiles.org/")}{" "}
      {link("© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright")}
      {basemap === "satellite" &&
        `. Images ${imageryCredits(at, start ? PREVIEW_ZOOM : camera.zoom).join(", ")}`}
      {showsDarkSky && ". Light pollution Falchi et al. 2016, CC BY-NC 4.0"}.{" "}
      {!start && (
        <>
          <button type="button" onClick={() => setTab("sources")} className="underline">
            All sources
          </button>
          .{" "}
        </>
      )}
      For planning, not navigation
    </p>
  );
}
