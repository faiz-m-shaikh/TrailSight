"use client";

import type { Coordinates } from "@/core/geo";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Section } from "./parts";
import { useOfficialForecast } from "./useHike";

/** The forecast that the National Weather Service itself wrote for a day. */
export function OfficialWords({ at, date }: { at: Coordinates; date: string }) {
  const { data, error } = useOfficialForecast(at);
  const units = useSettings((state) => state.units);
  if (error) {
    return (
      <Section title="National Weather Service">
        <p className="text-[15px]">{error.message}</p>
      </Section>
    );
  }
  const periods = data?.periods.filter((period) => period.date === date) ?? [];
  if (!data || periods.length === 0) return null;
  return (
    <Section title="National Weather Service">
      {periods.map(({ name, text }) => (
        <p key={name} className="mb-2 text-[15px] leading-relaxed">
          <strong>{name}.</strong> {text}
        </p>
      ))}
      <p className="text-soft text-[12px]">
        Official forecast for land around {f.height(data.elevation, units)}, updated{" "}
        {f.dayTime(data.updated)}
      </p>
    </Section>
  );
}
