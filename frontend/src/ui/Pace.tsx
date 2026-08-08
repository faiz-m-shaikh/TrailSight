"use client";

import { PACES, PACE_LIMITS, paceName, type Pace, type PaceName } from "@/core/hike";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Choice } from "./parts";

const NAMES: [PaceName, string][] = [
  ["relaxed", "Relaxed"],
  ["steady", "Steady"],
  ["fast", "Fast"],
];

/** Three usual ways to walk. None is marked while someone uses numbers of their own. */
export function PaceChoice() {
  const { pace, setPace } = useSettings();
  return (
    <Choice
      label="Pace"
      value={paceName(pace) ?? ""}
      options={NAMES}
      onChange={(name) => name && setPace({ ...PACES[name], stop: pace.stop })}
    />
  );
}

const KM_PER_MILE = 1.609344;

/** The numbers behind a pace, to make it one's own. */
export function PaceSliders() {
  const { pace, setPace, units } = useSettings();
  const speed =
    units === "metric"
      ? `${pace.speed.toFixed(1)} km/h`
      : `${(pace.speed / KM_PER_MILE).toFixed(1)} mph`;
  const rows: [keyof Pace, string, string][] = [
    ["speed", "Speed on level ground", speed],
    ["rest", "Breaks in every hour", `${pace.rest} min`],
    ["stop", "Time at the highest point", pace.stop === 0 ? "None" : f.duration(pace.stop / 60)],
  ];
  return (
    <div className="mt-4 space-y-3">
      {rows.map(([key, name, value]) => (
        <label key={key} className="block text-[14px]">
          <span className="flex justify-between">
            {name} <strong className="tabular">{value}</strong>
          </span>
          <Slider
            {...PACE_LIMITS[key]}
            value={pace[key]}
            valueText={value}
            onChange={(next) => setPace({ ...pace, [key]: next })}
          />
        </label>
      ))}
    </div>
  );
}

function Slider({
  min,
  max,
  step,
  value,
  valueText,
  onChange,
}: {
  min: number;
  max: number;
  step: number;
  value: number;
  valueText: string;
  onChange: (value: number) => void;
}) {
  const share = ((value - min) / (max - min)) * 100;
  return (
    <span className="relative mt-1 block h-7">
      <span className="bg-line absolute inset-x-0 top-[11px] h-1.5 overflow-hidden rounded-full">
        <span className="bg-accent absolute inset-y-0 left-0" style={{ width: `${share}%` }} />
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        // Steps of a tenth would otherwise pile up small errors, and no preset would match.
        onChange={(event) => onChange(Number(Number(event.target.value).toFixed(1)))}
        className="timeline absolute inset-0 h-7 w-full"
      />
    </span>
  );
}
