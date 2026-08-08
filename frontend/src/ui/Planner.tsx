"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";

import { daylight, type Plan } from "@/core/plan";
import { HOUR_MS, type Day } from "@/core/weather";
import { useApp, usePick } from "@/state/app";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { PaceChoice, PaceSliders } from "./Pace";
import { Button, Section } from "./parts";
import type { Hike } from "./useHike";

/** The part of a day in which anyone would set off or come back. */
const [FROM_HOUR, TO_HOUR] = [3, 23];
const STEP_MS = HOUR_MS / 4;
const BEFORE_DARK_MS = HOUR_MS / 2;

const toFiveMinutes = (hours: number) => Math.round(hours * 12) / 12;

/** When to start and when to be back, at one's own pace. */
export function Planner({ hike, plan }: { hike: Hike; plan: Plan | null }) {
  const { day, start, setPlan } = usePick("day", "start", "setPlan");
  const pace = useSettings((state) => state.pace);
  const [isOwn, setOwn] = useState(false);
  const forecast = hike.forecast;
  if (!forecast) return null;
  const date = forecast.days[day];
  const zone = forecast.timezone;
  const light = daylight(date, forecast.utcOffsetSeconds);
  if (!plan) {
    return (
      <Section title="Your pace">
        <PaceChoice />
        <PaceSliders />
        <p className="mt-4 text-[15px]">
          No start on this day fits into the daylight that is left.{" "}
          <button
            type="button"
            onClick={() => setPlan({ start: Math.round(light.from / STEP_MS) * STEP_MS })}
            className="text-link font-semibold hover:underline"
          >
            Plan it anyway
          </button>
        </p>
      </Section>
    );
  }
  // Rounded first, so that the two parts add up to the whole as it is shown.
  const total = toFiveMinutes(plan.hours);
  const resting = toFiveMinutes((plan.hours - pace.stop / 60) * (pace.rest / 60) + pace.stop / 60);
  const latest = light.to - BEFORE_DARK_MS - plan.hours * HOUR_MS;
  const top = plan.stops.find(({ label }) => label === "High point");
  const moments: [string, number][] = [
    ["Start", plan.start],
    ...(top ? [["Top", top.time] as [string, number]] : []),
    ["Back", plan.finish],
  ];
  return (
    <Section title="Your pace">
      <PaceChoice />
      <button
        type="button"
        aria-expanded={isOwn}
        onClick={() => setOwn(!isOwn)}
        className="text-link mt-1 flex min-h-10 items-center gap-1.5 text-[14px] font-semibold"
      >
        <SlidersHorizontal className="size-4" /> {isOwn ? "Hide details" : "Set your own pace"}
      </button>
      {isOwn && <PaceSliders />}
      <dl className="tabular bg-wash mt-2 flex justify-between rounded-2xl px-4 py-3">
        {moments.map(([name, time]) => (
          <div key={name}>
            <dt className="text-soft text-[12px]">{name}</dt>
            <dd className="text-[20px] leading-tight font-semibold">{f.clock(time, zone)}</dd>
          </div>
        ))}
      </dl>
      <DayBar
        plan={plan}
        light={light}
        zone={zone}
        date={date}
        offset={forecast.utcOffsetSeconds}
      />
      <p className="text-[14px] leading-relaxed">
        {f.duration(total)} in all: {f.duration(total - resting)} of walking and{" "}
        {f.duration(resting)} of breaks.{" "}
        {latest > light.from ? (
          <>
            Set off by <strong className="tabular">{f.clock(latest, zone)}</strong> at the latest to
            be back before dark.
          </>
        ) : (
          "At this pace the whole day is too short to be back before dark."
        )}
      </p>
      {start !== null && (
        <Button onClick={() => setPlan({ start: null })} className="mt-3">
          Back to the best start
        </Button>
      )}
    </Section>
  );
}

/** The day from night to night, with the hike as a bar that can be moved. */
function DayBar({
  plan,
  light,
  zone,
  date,
  offset,
}: {
  plan: Plan;
  light: { from: number; to: number };
  zone: string;
  date: Day;
  offset: number;
}) {
  const setPlan = useApp((state) => state.setPlan);
  const midnight = Date.parse(`${date.date}T00:00:00Z`) - offset * 1000;
  const [from, to] = [midnight + FROM_HOUR * HOUR_MS, midnight + TO_HOUR * HOUR_MS];
  const place = (time: number) => Math.min(Math.max((time - from) / (to - from), 0), 1) * 100;
  const between = (a: number, b: number) => ({ left: `${place(a)}%`, width: `${place(b) - place(a)}%` }); // prettier-ignore
  const isLate = plan.finish > light.to;
  return (
    <div className="mt-4 mb-2">
      <div className="relative h-11">
        <div className="absolute inset-x-0 top-2 h-5 overflow-hidden rounded-full bg-[#1b2a44]">
          <span
            className="absolute inset-y-0 bg-[#ffd98a]"
            style={between(light.from, light.to)}
            aria-hidden="true"
          />
        </div>
        <span
          aria-hidden="true"
          className={`absolute top-3 h-3 rounded-full ${isLate ? "bg-stop" : "bg-[#0a758a]"}`}
          style={between(plan.start, plan.finish)}
        />
        <input
          type="range"
          aria-label="Start of the hike"
          aria-valuetext={f.clock(plan.start, zone)}
          min={from}
          max={to}
          step={STEP_MS}
          value={Math.min(Math.max(plan.start, from), to)}
          onChange={(event) => setPlan({ start: Number(event.target.value) })}
          className="timeline absolute inset-x-0 top-1 h-7 w-full"
        />
        <span
          className="tabular text-soft absolute top-8 text-[11px]"
          style={{ left: `${place(light.from)}%` }}
        >
          {f.clock(light.from, zone)}
        </span>
        <span
          className="tabular text-soft absolute top-8 -translate-x-full text-[11px]"
          style={{ left: `${place(light.to)}%` }}
        >
          {f.clock(light.to, zone)}
        </span>
      </div>
      <p className="text-soft mt-1 text-[12px]">Drag to change the start. Yellow is daylight</p>
    </div>
  );
}
