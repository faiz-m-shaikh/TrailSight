"use client";

import { useState } from "react";

import type { Plan } from "@/core/plan";
import { mainHazards } from "@/core/suitability";
import { confidenceAt, rainChanceAt } from "@/core/trust";
import { extent, hoursBetween, worstOf } from "@/core/weather";
import { inUnitedStates } from "@/data/safety";
import { useApp } from "@/state/app";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Note } from "./parts";
import type { Hike } from "./useHike";
import { useNow } from "./useNow";
import { VERDICT } from "./verdict";

const HAZARDS_SHOWN = 2;

/** Whether the chosen day suits this hike, and when to go. */
export function Answer({
  plan,
  hike,
  hasObstacles,
}: {
  plan: Plan | null;
  hike: Hike;
  /** A closure, warning or danger that good weather does not make up for. */
  hasObstacles: boolean;
}) {
  const units = useSettings((state) => state.units);
  const [all, setAll] = useState(false);
  const points = hike.along!;
  const zone = points[0].forecast.timezone;
  const now = useNow();
  if (!plan?.suitability) {
    return (
      <div className="mt-4">
        <p className="text-[20px] font-semibold">Does not fit in one day of daylight</p>
        <Note>Choose another day, a faster pace, or treat it as an overnight trip.</Note>
      </div>
    );
  }
  const { verdict, hazards } = plan.suitability;
  const isOverruled = hasObstacles && verdict !== "avoid";
  const main = mainHazards(hazards);
  const hours = hoursBetween(
    worstOf(points.map((p) => p.forecast.hours)),
    plan.start - 3_600_000,
    plan.finish,
  );
  const temps = extent(hours.map((hour) => hour.temperature));
  const middle = (plan.start + plan.finish) / 2;
  // The model was only tested in the United States. Elsewhere the provider's own chance is used.
  const calibrated = inUnitedStates(hike.at)
    ? Math.max(
        ...[plan.start, middle, plan.finish].map(
          (time) => rainChanceAt(points[0].forecast.hours, time, now) ?? -1,
        ),
      )
    : -1;
  const rain =
    calibrated >= 0 ? calibrated * 100 : (extent(hours.map((h) => h.rainChance))?.[1] ?? null);
  const isCold = (temps?.[1] ?? 10) < 0;
  const confidence = {
    firm: "This close, forecasts are usually right.",
    fair: "Details can still shift.",
    rough: "Too far ahead for more than a rough idea.",
  };
  return (
    <div className="mt-4">
      <p className="flex items-center gap-2.5 text-[24px] leading-tight font-semibold">
        <span
          className={`size-4 shrink-0 rounded-full ${isOverruled ? "bg-stop" : VERDICT[verdict].tone}`}
        />
        {isOverruled ? "Check the conditions first" : VERDICT[verdict].title}
      </p>
      {isOverruled && (
        <p className="mt-1 text-[15px]">
          The weather is {verdict === "good" ? "good" : "manageable"}, but something else can rule
          this hike out.
        </p>
      )}
      <p className="mt-1 text-[16px]">
        Start at <strong className="tabular">{f.clock(plan.start, zone)}</strong>, back around{" "}
        <strong className="tabular">{f.clock(plan.finish, zone)}</strong>.
      </p>
      <Daylight plan={plan} hike={hike} />
      {plan.finishesAfterDark && (
        <p className="text-stop mt-2 font-semibold">
          You would finish after dark. Start earlier or bring a headlamp.
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {main.slice(0, all ? undefined : HAZARDS_SHOWN).map((hazard) => (
          <li
            key={hazard.code}
            className={`border-l-4 pl-3 text-[15px] ${hazard.severity === "severe" ? "border-stop" : "border-caution"}`}
          >
            <strong>{f.inUnits(hazard.title, units)}</strong> from {f.clock(hazard.time, zone)}.{" "}
            {hazard.advice}
          </li>
        ))}
      </ul>
      {main.length > HAZARDS_SHOWN && !all && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="text-link mt-1 min-h-9 text-[14px] font-semibold"
        >
          {main.length - HAZARDS_SHOWN} more
        </button>
      )}
      <dl className="tabular mt-4 grid grid-cols-3 gap-3">
        <Figure
          name="Temperature"
          value={
            temps ? `${f.temperature(temps[0], units)} to ${f.temperature(temps[1], units)}` : "–"
          }
        />
        <Figure
          name={isCold ? "Chance of snow" : "Chance of rain"}
          value={rain === null ? "–" : `${Math.round(rain)}%`}
        />
        <Figure
          name="Strongest gusts"
          value={f.speed(extent(hours.map((h) => h.gust))?.[1], units)}
        />
      </dl>
      <div className="mt-3">
        <Note>{confidence[confidenceAt(middle, now)]}</Note>
      </div>
    </div>
  );
}

function Daylight({ plan, hike }: { plan: Plan; hike: Hike }) {
  const day = useApp((state) => state.day);
  const { days, timezone } = hike.along![0].forecast;
  const { sunrise, sunset } = days[day];
  if (!sunrise || !sunset) return null;
  const spare = (sunset - plan.finish) / 3_600_000;
  return (
    <p className="tabular text-soft mt-0.5 text-[14px]">
      Light from {f.clock(sunrise, timezone)} to {f.clock(sunset, timezone)}
      {spare > 0.25 && `, so ${f.duration(spare)} to spare`}.
    </p>
  );
}

const Figure = ({ name, value }: { name: string; value: string }) => (
  <div>
    <dt className="text-soft text-[13px]">{name}</dt>
    <dd className="text-[17px] font-semibold">{value}</dd>
  </div>
);
