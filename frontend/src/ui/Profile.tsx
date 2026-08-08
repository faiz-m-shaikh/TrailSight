"use client";

import { memo, useEffect, useId, useMemo, useRef, useState } from "react";

import type { ProfilePoint } from "@/core/hike";
import { pointAt } from "@/core/tour";
import { extent } from "@/core/weather";
import { useApp } from "@/state/app";
import { useSettings } from "@/state/settings";
import { useTour } from "@/state/tour";
import * as f from "./format";

const WIDTH = 340;
const TOP = 16;
/** Slope in percent from which a stretch counts as steep, and as very steep. */
const [STEEP, VERY_STEEP] = [12, 22];
const SLOPE_WINDOW_M = 180;
const COLORS = ["var(--color-accent)", "var(--color-caution)", "var(--color-stop)"];

/** Slope around each point, in percent, over a stretch long enough to feel it. */
export function slopes(points: ProfilePoint[]): number[] {
  let [from, to] = [0, 0];
  return points.map((point) => {
    while (point.along - points[from].along > SLOPE_WINDOW_M / 2) from += 1;
    while (to < points.length - 1 && points[to].along - point.along < SLOPE_WINDOW_M / 2) to += 1;
    const run = points[to].along - points[from].along;
    return run > 0 ? ((points[to].elevation - points[from].elevation) / run) * 100 : 0;
  });
}

const grade = (slope: number) =>
  Math.abs(slope) >= VERY_STEEP ? 2 : Math.abs(slope) >= STEEP ? 1 : 0;

/** How a profile is drawn at a height in pixels. */
function shapeOf(points: ProfilePoint[], height: number) {
  const [low, high] = extent(points.map((p) => p.elevation))!;
  const total = points[points.length - 1].along || 1;
  const span = Math.max(high - low, 60);
  const x = (along: number) => (along / total) * WIDTH;
  const y = (elevation: number) => height - 4 - ((elevation - low) / span) * (height - 4 - TOP);
  const at = (p: ProfilePoint) => `${x(p.along).toFixed(1)},${y(p.elevation).toFixed(1)}`;
  const slope = slopes(points);
  // Neighbours of one grade are drawn as one line.
  const stretches: { grade: number; path: string }[] = [];
  points.forEach((point, i) => {
    const own = grade(slope[i]);
    const current = stretches[stretches.length - 1];
    if (current?.grade === own) current.path += `L${at(point)}`;
    else stretches.push({ grade: own, path: `M${at(points[Math.max(i - 1, 0)])}L${at(point)}` });
  });
  return { total, low, high, x, y, area: points.map(at).join("L"), stretches, slope };
}
type Shape = ReturnType<typeof shapeOf>;

/** The hills themselves, which stay as they are while a marker moves over them. */
const Hills = memo(function Hills({ shape, height }: { shape: Shape; height: number }) {
  const gradient = useId();
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      preserveAspectRatio="none"
      style={{ height }}
      className="block w-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.32" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0.04" />
        </linearGradient>
      </defs>
      <path d={`M0,${height}L${shape.area}L${WIDTH},${height}Z`} fill={`url(#${gradient})`} />
      {shape.stretches.map(({ grade: own, path }) => (
        <path
          key={path}
          d={path}
          fill="none"
          stroke={COLORS[own]}
          strokeWidth="2.6"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
});

const Ends = ({ shape: { low, total } }: { shape: Shape }) => {
  const units = useSettings((state) => state.units);
  return (
    <div className="tabular text-soft flex justify-between text-[11px]">
      <span>{f.height(low, units)}</span>
      <span>{f.length(total, units)}</span>
    </div>
  );
};

const Highest = ({ shape: { high } }: { shape: Shape }) => {
  const units = useSettings((state) => state.units);
  return (
    <span className="tabular text-soft pointer-events-none absolute top-0 left-0 z-10 text-[11px]">
      {f.height(high, units)}
    </span>
  );
};

const DOT = "bg-accent border-ink pointer-events-none size-3.5 rounded-full border-2";
const shareAt = (event: React.PointerEvent<HTMLElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
};

/** Heights along a route, coloured by how steep it is. */
export function Profile({
  points,
  height = 120,
  isPlain = false,
}: {
  points: ProfilePoint[];
  height?: number;
  /** Without the words below. */
  isPlain?: boolean;
}) {
  const show = useApp((state) => state.show);
  const units = useSettings((state) => state.units);
  const [index, setIndex] = useState<number | null>(null);
  const shape = useMemo(() => shapeOf(points, height), [points, height]);
  const point = index === null ? null : points[index];
  const scrub = (event: React.PointerEvent<HTMLDivElement>) => {
    const found = nearestIndex(points, shareAt(event) * shape.total);
    setIndex(found);
    const [longitude, latitude] = points[found].position;
    show({ cursor: { longitude, latitude } });
  };
  const leave = () => {
    setIndex(null);
    show({ cursor: null });
  };
  return (
    <figure>
      <div
        className="relative touch-pan-y"
        role="img"
        aria-label={`Elevation along the trail, from ${f.height(shape.low, units)} to ${f.height(shape.high, units)}`}
        onPointerDown={scrub}
        onPointerMove={scrub}
        onPointerLeave={leave}
      >
        <Highest shape={shape} />
        <Hills shape={shape} height={height} />
        {point && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-px bg-[color-mix(in_srgb,var(--color-ink)_45%,transparent)]"
            style={{ left: `${(point.along / shape.total) * 100}%` }}
          >
            <span
              className={`${DOT} absolute -translate-x-1/2 -translate-y-1/2`}
              style={{ top: shape.y(point.elevation) }}
            />
          </span>
        )}
      </div>
      <Ends shape={shape} />
      {!isPlain && (
        <figcaption className="tabular text-soft mt-1.5 text-[13px]">
          {point ? (
            `${f.length(point.along, units)} from the start, ${f.height(point.elevation, units)}, slope ${Math.round(Math.abs(shape.slope[index!]))}%`
          ) : (
            <span className="flex flex-wrap gap-x-4">
              {["Gentle", `Steep, over ${STEEP}%`, `Very steep, over ${VERY_STEEP}%`].map(
                (name, i) => (
                  <span key={name} className="flex items-center gap-1.5">
                    <span className="h-1 w-4 rounded-full" style={{ background: COLORS[i] }} />
                    {name}
                  </span>
                ),
              )}
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * The profile below a preview. The marker follows every frame by moving two elements, without
 * drawing anything again, which keeps it as smooth as the map.
 */
export function TourProfile({ points, height }: { points: ProfilePoint[]; height: number }) {
  const shape = useMemo(() => shapeOf(points, height), [points, height]);
  const ahead = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const follow = ({ share }: { share: number }) => {
      // The store reports once more while the preview is already being taken away.
      if (!ahead.current || !line.current || !dot.current) return;
      const { elevation } = pointAt(points, share);
      // Both are as wide as the profile, so a share of their own width is a share of the way.
      ahead.current.style.transform = `translateX(${share * 100}%)`;
      line.current.style.transform = `translateX(${share * 100}%)`;
      dot.current.style.transform = `translate(-50%, ${(shape.y(elevation) - 7).toFixed(2)}px)`;
    };
    follow(useTour.getState());
    return useTour.subscribe(follow);
  }, [points, shape]);
  const scrub = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    if (event.buttons > 0 || event.type === "pointerdown") useTour.getState().seek(shareAt(event));
  };
  return (
    <figure>
      <div
        className="relative cursor-pointer touch-none overflow-x-clip"
        onPointerDown={scrub}
        onPointerMove={scrub}
      >
        <Highest shape={shape} />
        <Hills shape={shape} height={height} />
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div
            ref={ahead}
            className="absolute inset-0 bg-[color-mix(in_srgb,var(--color-paper)_58%,transparent)] will-change-transform"
          />
        </div>
        <div
          ref={line}
          className="pointer-events-none absolute inset-0 will-change-transform"
          aria-hidden="true"
        >
          <span className="absolute inset-y-0 left-0 w-px bg-[color-mix(in_srgb,var(--color-ink)_45%,transparent)]" />
          <span ref={dot} className={`${DOT} absolute top-0 left-0 will-change-transform`} />
        </div>
      </div>
      <Ends shape={shape} />
    </figure>
  );
}

function nearestIndex(points: ProfilePoint[], along: number): number {
  const next = points.findIndex((point) => point.along >= along);
  if (next <= 0) return next === 0 ? 0 : points.length - 1;
  return points[next].along - along < along - points[next - 1].along ? next : next - 1;
}
