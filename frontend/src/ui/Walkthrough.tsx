"use client";

import { Compass, Minus, Pause, Play, Plus, RotateCcw, RotateCw, X } from "lucide-react";
import { useEffect, useMemo } from "react";

import type { ProfilePoint } from "@/core/hike";
import { pointAt } from "@/core/tour";
import { useSettings } from "@/state/settings";
import { useTour } from "@/state/tour";
import * as f from "./format";
import { TourProfile } from "./Profile";

const SPEEDS = [1, 2, 0.5];
const [TURN, ZOOM] = [45, 0.7];
/** After the end the map goes back by itself, unless someone is still looking around. */
const LINGER_MS = 2500;
/** Numbers change this often along the way, which is as fast as anyone can read. */
const READINGS = 400;

/** Climbed so far at each point, in metres. */
function climbed(points: ProfilePoint[]): ProfilePoint[] {
  let sum = 0;
  return points.map((point, i) => {
    if (i > 0) sum += Math.max(point.elevation - points[i - 1].elevation, 0);
    return { ...point, elevation: sum };
  });
}

/** The controls while the map flies along a trail: where you are, how far, and how much climb. */
export function Walkthrough() {
  const { tour, playing, speed, pilot, toggle, setSpeed, stop } = useTour();
  const profile = tour?.profile;
  useReturn();
  if (!tour || !profile) return null;
  const small = "hover:bg-line grid size-10 place-items-center rounded-full disabled:opacity-40 [&_svg]:size-[18px]"; // prettier-ignore
  const looks = [
    { name: "Turn left", icon: RotateCcw, act: () => pilot?.turn({ bearing: -TURN }) },
    { name: "Turn right", icon: RotateCw, act: () => pilot?.turn({ bearing: TURN }) },
    { name: "Zoom out", icon: Minus, act: () => pilot?.turn({ zoom: -ZOOM }) },
    { name: "Zoom in", icon: Plus, act: () => pilot?.turn({ zoom: ZOOM }) },
    { name: "Look ahead again", icon: Compass, act: () => pilot?.straighten() },
  ];
  return (
    <section
      aria-label="Trail preview"
      className="bg-paper shadow-panel rise w-full max-w-[680px] self-center rounded-[28px] p-4 md:p-5"
    >
      <header className="mb-3 flex items-center gap-3">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          disabled={!pilot}
          onClick={toggle}
          className="bg-accent text-accentink grid size-12 shrink-0 place-items-center rounded-full disabled:opacity-50"
        >
          {playing ? (
            <Pause className="size-5" fill="currentColor" />
          ) : (
            <Play className="ml-0.5 size-5" fill="currentColor" />
          )}
        </button>
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold">
          {tour.name}
          <span className="text-soft block truncate text-[13px] font-normal">
            {tour.isReturn ? "The way there. Drag to turn" : "Drag to look around"}
          </span>
        </h2>
        <button
          type="button"
          aria-label={`Speed ${speed} times. Change it`}
          onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
          className="bg-wash hover:bg-line tabular h-10 w-12 shrink-0 rounded-full text-[14px] font-semibold"
        >
          {speed === 0.5 ? "½×" : `${speed}×`}
        </button>
        <button
          type="button"
          aria-label="Close the preview"
          onClick={stop}
          className="bg-wash hover:bg-line grid size-10 shrink-0 place-items-center rounded-full"
        >
          <X className="size-5" />
        </button>
      </header>
      <TourProfile points={profile} height={84} />
      <div className="mt-2 flex items-end justify-between gap-3">
        <Figures profile={profile} />
        <div
          role="group"
          aria-label="Look around"
          className="bg-wash flex shrink-0 rounded-full max-md:hidden"
        >
          {looks.map(({ name, icon: Icon, act }) => (
            <button
              key={name}
              type="button"
              title={name}
              aria-label={name}
              disabled={!pilot}
              onClick={act}
              className={small}
            >
              <Icon />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function Figures({ profile }: { profile: ProfilePoint[] }) {
  const units = useSettings((state) => state.units);
  const share = useTour((state) => Math.round(state.share * READINGS) / READINGS);
  const climbs = useMemo(() => climbed(profile), [profile]);
  const { along, elevation } = pointAt(profile, share);
  const last = profile.length - 1;
  const figures = [
    ["Distance", f.length(along, units), `of ${f.length(profile[last].along, units)}`],
    [
      "Climbed",
      f.height(pointAt(climbs, share).elevation, units),
      `of ${f.height(climbs[last].elevation, units)}`,
    ],
    ["Height", f.height(elevation, units), "above the sea"],
  ];
  return (
    <dl className="tabular grid flex-1 grid-cols-3 gap-3">
      {figures.map(([name, value, detail]) => (
        <div key={name}>
          <dt className="text-soft text-[12px]">{name}</dt>
          <dd className="text-[18px] leading-tight font-semibold">
            {value} <span className="text-soft block text-[12px] font-normal">{detail}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Goes back to the map a moment after the end. */
function useReturn(): void {
  const isDone = useTour((state) => state.tour !== null && state.share >= 1 && !state.playing);
  const touched = useTour((state) => state.touched);
  useEffect(() => {
    if (!isDone) return;
    const timer = setTimeout(() => useTour.getState().stop(), LINGER_MS);
    return () => clearTimeout(timer);
  }, [isDone, touched]);
}

/** Hides the map for the moment in which it changes place, and says what comes next. */
export function TourCover() {
  const isCovered = useTour((state) => state.isCovered);
  return <div aria-hidden="true" data-covered={isCovered} className="tour-cover" />;
}
