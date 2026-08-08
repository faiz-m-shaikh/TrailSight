"use client";

import { ArrowLeft, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import type { ProfilePoint } from "@/core/hike";
import { SHAPE_WORDS, type Trail } from "@/core/trail";
import { describeSky, extent } from "@/core/weather";
import { useApp, usePick } from "@/state/app";
import { MAX_COMPARED, useComparison } from "@/state/comparison";
import { useSettings, type Units } from "@/state/settings";
import * as f from "./format";
import type { Match } from "@/data/places";
import { findTrail, openTrail } from "./openTrail";
import { CheckFirst } from "./CheckFirst";
import { PlacePicker } from "./Search";
import { Busy, Note, SkyIcon } from "./parts";
import { PaceChoice } from "./Pace";
import { useHike } from "./useHike";
import { DayPicker, VERDICT } from "./verdict";

type Hike = ReturnType<typeof useHike>;

/** One look per trail, used for its line in the chart and the dot by its name. */
const LOOKS = [
  { stroke: "var(--color-accent)", dot: "bg-accent" },
  { stroke: "#f0893e", dot: "bg-[#f0893e]" },
  { stroke: "#a78bfa", dot: "bg-[#a78bfa]" },
];

/** Stays at the bottom of the panel while trails are being collected. */
export function CompareTray() {
  const { trails, setOpen, clear } = useComparison();
  if (trails.length === 0) return null;
  return (
    <section
      aria-label="Trails to compare"
      className="rise border-line bg-paper border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <ul className="mb-2.5 flex gap-1.5 overflow-x-auto">
        {trails.map((trail, index) => (
          <Chosen key={trail.id} trail={trail} index={index} />
        ))}
      </ul>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="bg-accent text-accentink min-h-11 flex-1 rounded-full text-[15px] font-semibold"
        >
          {trails.length < 2 ? "Find a trail to compare with" : `Compare ${trails.length} trails`}
        </button>
        <button
          type="button"
          onClick={clear}
          className="text-soft min-h-11 px-3 text-[14px] font-semibold"
        >
          Clear
        </button>
      </div>
    </section>
  );
}

/** A trail in the comparison, in its colour, with a button to take it out. */
function Chosen({ trail, index }: { trail: Trail; index: number }) {
  const toggle = useComparison((state) => state.toggle);
  return (
    <li className="pop bg-wash flex min-w-0 items-center rounded-full pl-3">
      <span className={`${LOOKS[index].dot} mr-2 size-2.5 shrink-0 rounded-full`} />
      <span className="max-w-32 truncate text-[13px] font-semibold">{trail.name}</span>
      <button
        type="button"
        aria-label={`Remove ${trail.name}`}
        onClick={() => toggle(trail)}
        className="text-soft hover:text-ink grid size-9 shrink-0 place-items-center"
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}

/** Up to three trails side by side, on the same day and at the same pace. */
export function CompareView() {
  const { trails, setOpen } = useComparison();
  const { day, setPlan, show } = usePick("day", "setPlan", "show");
  const units = useSettings((state) => state.units);
  const [hikes, setHikes] = useState<Record<string, Hike>>({});
  const report = useCallback(
    (id: string, hike: Hike) => setHikes((known) => ({ ...known, [id]: hike })),
    [],
  );
  useEffect(() => show({ trails }), [trails, show]);
  const columns = trails.map((trail) => ({ trail, hike: hikes[trail.id] as Hike | undefined }));
  const forecast = columns.find(({ hike }) => hike?.forecast)?.hike?.forecast;
  // Late in the day nothing fits today any more, so begin with tomorrow.
  const isTooLate =
    day === 0 && columns.every(({ hike }) => hike?.plans && !hike.plans[0] && hike.plans[1]);
  useEffect(() => {
    if (isTooLate) setPlan({ day: 1 });
  }, [isTooLate, setPlan]);
  const rows = compareRows(columns, day, units);
  return (
    <article aria-label="Compare trails" className="space-y-6 px-5 pt-1 pb-8">
      {trails.map((trail) => (
        <Loader key={trail.id} trail={trail} report={report} />
      ))}
      <header className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Back"
          onClick={() => setOpen(false)}
          className="bg-wash hover:bg-line grid size-10 place-items-center rounded-full"
        >
          <ArrowLeft className="size-5" />
        </button>
        <h2 className="text-[24px] font-semibold tracking-tight">Side by side</h2>
      </header>
      <section aria-label="Trails to compare" className="space-y-3">
        {trails.length < MAX_COMPARED && <AddTrail />}
        <ul className="flex flex-wrap gap-2">
          {trails.map((trail, index) => (
            <Chosen key={trail.id} trail={trail} index={index} />
          ))}
        </ul>
        {trails.length === MAX_COMPARED && <Note>Remove a trail to add another one.</Note>}
      </section>
      {forecast && <DayPicker days={forecast.days} day={day} setPlan={setPlan} />}
      <PaceChoice />
      <Profiles
        profiles={columns.flatMap(({ hike }, index) =>
          hike?.profile.data ? [{ points: hike.profile.data, look: LOOKS[index] }] : [],
        )}
        units={units}
      />
      <table className="tabular w-full table-fixed text-[15px]">
        <thead>
          <tr className="align-top">
            {columns.map(({ trail }, index) => (
              <th key={trail.id} scope="col" className="pr-3 pb-1 text-left last:pr-0">
                <span className={`${LOOKS[index].dot} mb-1.5 block h-1 w-8 rounded-full`} />
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    openTrail(trail);
                  }}
                  className="line-clamp-3 text-left leading-tight font-semibold hover:underline"
                >
                  {trail.name}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        {rows.map(({ name, cells, best }) => (
          <tbody key={name}>
            <tr>
              <th
                scope="colgroup"
                colSpan={columns.length}
                className="border-line text-soft border-t pt-2.5 text-left text-[13px] font-normal"
              >
                {name}
              </th>
            </tr>
            <tr className="align-top">
              {cells.map((cell, index) => (
                <td
                  key={columns[index].trail.id}
                  className={`pr-3 pb-2.5 first-letter:uppercase last:pr-0 ${best === index ? "text-link font-bold" : "font-semibold"}`}
                >
                  {cell ?? <span className="shimmer block h-4 w-14 rounded-full" />}
                </td>
              ))}
            </tr>
          </tbody>
        ))}
      </table>
      <CheckFirst about="compare" />
      <Note>Blue marks the shortest, flattest or calmest.</Note>
    </article>
  );
}

/** Finds any other trail by name, without leaving the comparison. */
function AddTrail() {
  const { trails, toggle } = useComparison();
  const client = useQueryClient();
  const [status, setStatus] = useState<string | null>(null);
  const add = async (match: Match) => {
    setStatus(`Looking up ${match.name}`);
    const trail = await findTrail(client, match).catch(() => null);
    if (!trail) return setStatus(`No trail was found for ${match.name}. Try the name of a trail.`);
    if (!trails.some(({ id }) => id === trail.id)) toggle(trail);
    setStatus(null);
  };
  return (
    <section aria-label="Add a trail">
      <PlacePicker
        label="Find another trail to compare"
        placeholder="Add a trail to compare"
        suggestsHikes
        // On a phone the keyboard covers half the screen, so the results need the other half.
        onFocus={() => useApp.getState().setSheet("full")}
        onChoose={(match) => void add(match)}
      />
      {status && (
        <p role="status" className="text-soft mt-2 text-[14px]">
          {status}
        </p>
      )}
    </section>
  );
}

/** Loads one trail. A hook per trail needs a component per trail. */
function Loader({ trail, report }: { trail: Trail; report: (id: string, hike: Hike) => void }) {
  const hike = useHike(trail);
  const { plans, profile, weather, details } = hike;
  useEffect(() => {
    report(trail.id, hike);
    // `hike` is a new object each time, so watch the parts that carry data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    trail.id,
    plans,
    profile.data,
    profile.error,
    weather.data,
    weather.error,
    details.data,
    details.error,
    report,
  ]);
  return null;
}

interface Row {
  name: string;
  /** Null while loading. */
  cells: (React.ReactNode | null)[];
  best: number | null;
}

function compareRows(
  columns: { trail: Trail; hike: Hike | undefined }[],
  day: number,
  units: Units,
): Row[] {
  const row = (
    name: string,
    cell: (hike: Hike) => React.ReactNode,
    lowest?: (hike: Hike) => number | null | undefined,
  ): Row => {
    const values = columns.map(({ hike }) => (hike && lowest?.(hike)) ?? null);
    const known = values.filter((value) => value !== null);
    const low = Math.min(...known);
    const isClear = known.length === columns.length && known.filter((v) => v === low).length === 1;
    return {
      name,
      cells: columns.map(({ hike }) => (hike ? cell(hike) : null)),
      best: isClear ? values.indexOf(low) : null,
    };
  };
  const plan = (hike: Hike) => hike.plans?.[day] ?? null;
  const distance = ({ total }: Hike) => total;
  const gust = (hike: Hike) =>
    extent(plan(hike)?.stops.map(({ hour }) => hour?.gust ?? null) ?? [])?.[1] ?? null;
  /** Null, shown as loading, until plans exist. After that a missing plan means no daylight. */
  const planned = (hike: Hike, text: (found: NonNullable<ReturnType<typeof plan>>) => string) => {
    const found = plan(hike);
    return found ? text(found) : hike.plans ? "–" : hike.weather.error ? "No forecast" : null;
  };
  return [
    row("Weather for the day", (hike) => {
      const verdict = plan(hike)?.suitability?.verdict;
      if (!verdict) return hike.plans ? "Not enough daylight" : planned(hike, () => "–");
      return (
        <span className="flex items-start gap-2 leading-tight">
          <span className={`${VERDICT[verdict].tone} mt-1 size-3 shrink-0 rounded-full`} />
          {VERDICT[verdict].title}
        </span>
      );
    }),
    row(
      "Distance",
      (hike) => {
        const total = distance(hike);
        return total && `${f.length(total, units)} ${SHAPE_WORDS[hike.shape]}`;
      },
      distance,
    ),
    row(
      "Walking time",
      (hike) => planned(hike, ({ hours }) => f.duration(hours)),
      (hike) => plan(hike)?.hours,
    ),
    row(
      "Climb",
      ({ climb }) => climb && f.height(climb.gain, units),
      ({ climb }) => climb?.gain,
    ),
    row("Highest point", ({ climb }) => climb && f.height(climb.max, units)),
    row(
      "Steepest",
      ({ climb }) => climb && `${Math.round(climb.steepest)}%`,
      ({ climb }) => climb?.steepest,
    ),
    row("Difficulty", ({ trail }) => trail.facts.difficulty ?? "Not recorded"),
    row("Best start", (hike) =>
      planned(hike, ({ start }) => f.clock(start, hike.forecast?.timezone)),
    ),
    row("Sky", (hike) => {
      const date = hike.forecast?.days[day];
      if (!date) return hike.weather.error ? "No forecast" : null;
      return (
        <span className="flex items-center gap-1.5">
          <SkyIcon sky={describeSky(date.code).sky} className="size-6" />
          {f.temperature(date.high, units)}
        </span>
      );
    }),
    row("Strongest gusts", (hike) => planned(hike, () => f.speed(gust(hike), units)), gust),
    row("Water on the way", ({ facilities, details }) =>
      details.isPending && details.fetchStatus !== "idle"
        ? null
        : details.error
          ? "Unknown"
          : countWater(
              facilities.filter(({ kind }) => kind === "water" || kind === "spring").length,
            ),
    ),
    row("Dogs", ({ trail }) => trail.facts.dogs?.replaceAll("_", " ") ?? "Not recorded"),
  ];
}

const countWater = (count: number) => (count === 0 ? "None mapped" : `${count} mapped`);

const [width, height] = [380, 130];

/** All climbs to one scale, so a longer or steeper one looks like it. */
function Profiles({
  profiles,
  units,
}: {
  profiles: { points: ProfilePoint[]; look: (typeof LOOKS)[number] }[];
  units: Units;
}) {
  if (profiles.length === 0) return <Busy>Reading the terrain along each trail</Busy>;
  const longest = Math.max(...profiles.map(({ points }) => points.at(-1)!.along));
  const [low, high] = extent(
    profiles.flatMap(({ points }) => points.map(({ elevation }) => elevation)),
  )!;
  const span = Math.max(high - low, 100);
  return (
    <figure>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label={`Climbs compared, from ${f.height(low, units)} to ${f.height(high, units)}`}
      >
        <path d={`M0,${height - 1}H${width}`} stroke="var(--color-line)" />
        {profiles.map(({ points, look }) => (
          <path
            key={look.stroke}
            d={`M${points
              .map(
                ({ along, elevation }) =>
                  `${((along / longest) * width).toFixed(1)},${(height - 6 - ((elevation - low) / span) * (height - 14)).toFixed(1)}`,
              )
              .join("L")}`}
            pathLength="1"
            className="draw"
            fill="none"
            stroke={look.stroke}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <figcaption className="text-soft tabular flex justify-between text-[13px]">
        <span>
          {f.height(low, units)} to {f.height(high, units)}
        </span>
        <span>{f.length(longest, units)} one way</span>
      </figcaption>
    </figure>
  );
}
