"use client";

import { useMemo, useState } from "react";

import type { PackingGroup } from "@/core/packing";
import type { OfficialHike, Park } from "@/core/parks";
import type { Permit } from "@/core/trail";
import { useApp } from "@/state/app";
import { useSettings } from "@/state/settings";
import { packFor } from "./packFor";
import { Section } from "./parts";
import { useAvalanche, useGround, useSnowStation, type Hike } from "./useHike";

const GROUPS: [PackingGroup, string][] = [
  ["trail", "For this trail"],
  ["day", "For this day"],
  ["always", "Always"],
];

/** What to bring for this trail on the chosen day, to tick off while packing. */
export function Packing({
  hike,
  park,
  official,
  permits,
}: {
  hike: Hike;
  park: Park | null;
  official: OfficialHike | null;
  permits: Permit[];
}) {
  const day = useApp((state) => state.day);
  const units = useSettings((state) => state.units);
  const [packed, setPacked] = useState<ReadonlySet<string>>(new Set());
  const [kids, setKids] = useState(false);
  const [dog, setDog] = useState(false);
  const ground = useGround(hike, day).data;
  const station = useSnowStation(hike.at, hike.climb?.max ?? null).data;
  const avalanche = useAvalanche(hike.at).data;
  const isReady = Boolean(hike.forecast && hike.climb);
  const items = useMemo(
    () =>
      isReady
        ? packFor({
            hike, day, park, official, permits, units,
            snow: Math.max(ground?.snow?.[1] ?? 0, station?.depth ?? 0),
            avalancheDanger: avalanche?.level ?? null,
            isBeginnerGroup: kids,
            withDog: dog,
          })
        : [],
    [isReady, hike, day, park, official, permits, units, ground, station, avalanche, kids, dog],
  ); // prettier-ignore
  if (items.length === 0) return null;
  const done = items.filter(({ item }) => packed.has(item)).length;
  const toggle = (item: string) => {
    const next = new Set(packed);
    if (!next.delete(item)) next.add(item);
    setPacked(next);
  };
  const chip = "bg-wash hover:bg-line aria-pressed:bg-accent aria-pressed:text-accentink min-h-9 rounded-full px-3.5 text-[13px] font-semibold"; // prettier-ignore
  return (
    <Section title="What to pack" id="packing">
      <div className="mb-2 flex items-center gap-2">
        <button type="button" aria-pressed={kids} onClick={() => setKids(!kids)} className={chip}>
          With kids
        </button>
        <button type="button" aria-pressed={dog} onClick={() => setDog(!dog)} className={chip}>
          With a dog
        </button>
        <span className="tabular text-soft ml-auto text-[13px]">
          {done === items.length ? "All packed" : `${done} of ${items.length}`}
        </span>
      </div>
      <span className="bg-line mb-3 block h-1 overflow-hidden rounded-full" aria-hidden="true">
        <span
          className="bg-accent block h-full origin-left rounded-full transition-transform duration-500 ease-(--ease-out)"
          style={{ transform: `scaleX(${done / items.length})` }}
        />
      </span>
      {GROUPS.map(([group, title]) => {
        const own = items.filter((entry) => entry.group === group);
        if (own.length === 0) return null;
        return (
          <div key={group} className="mb-4 last:mb-0">
            <h4 className="text-soft text-[13px] font-semibold">{title}</h4>
            <ul className="divide-line divide-y">
              {own.map(({ item, why }) => (
                <li key={item}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                    <input
                      type="checkbox"
                      checked={packed.has(item)}
                      onChange={() => toggle(item)}
                      className="accent-accent size-5 shrink-0"
                    />
                    <span
                      className={`text-[15px] leading-snug transition-opacity duration-300 ${packed.has(item) ? "line-through opacity-45" : ""}`}
                    >
                      {item}
                      <span className="text-soft block text-[13px] first-letter:uppercase">
                        {why}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </Section>
  );
}
