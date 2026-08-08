"use client";

import { useMemo } from "react";

import { nearestOnLine } from "@/core/geo";
import type { Trail } from "@/core/trail";
import { useSettings } from "@/state/settings";
import { FACILITY_NAMES } from "./facilityNames";
import { FACILITY_PATHS } from "./facilityPaths";
import * as f from "./format";
import { Busy, Problem, Section } from "./parts";
import type { Hike } from "./useHike";

/** What is known about the path, and the water, parking and shelter beside it. */
export function AlongTheWay({ hike }: { hike: Hike }) {
  const { trail, details } = hike;
  return (
    <Section title="Along the way">
      <Facts trail={trail} />
      {details.isPending && <Busy>Looking for water, parking and shelter</Busy>}
      {details.error && <Problem error={details.error} retry={() => void details.refetch()} />}
      <Facilities hike={hike} />
    </Section>
  );
}

function Facts({ trail: { facts } }: { trail: Trail }) {
  const rows: [string, string | null][] = [
    ["Difficulty", facts.difficulty], ["Surface", facts.surface],
    ["Dogs", facts.dogs === "leashed" ? "on a leash" : facts.dogs], ["Bikes", facts.bikes],
    ["Fee", facts.fee], ["Managed by", facts.operator],
  ]; // prettier-ignore
  const known = rows.filter(([, value]) => value);
  if (known.length === 0) return null;
  return (
    <dl className="mb-4 grid grid-cols-3 gap-3 text-[15px]">
      {known.map(([name, value]) => (
        <div key={name}>
          <dt className="text-soft text-[13px]">{name}</dt>
          <dd className="font-semibold first-letter:uppercase">{value!.replaceAll("_", " ")}</dd>
        </div>
      ))}
    </dl>
  );
}

function Facilities({ hike: { facilities, route } }: { hike: Hike }) {
  const units = useSettings((state) => state.units);
  const rows = useMemo(
    () =>
      facilities
        .map((facility) => ({ facility, ...nearestOnLine(facility.position, route) }))
        .filter(({ distance }) => distance < 600)
        .sort((a, b) => a.along - b.along)
        .slice(0, 24),
    [facilities, route],
  );
  return (
    <ul>
      {rows.map(({ facility, along, distance }) => (
        <li
          key={facility.id}
          className="border-line flex items-center gap-3 border-t py-2 text-[15px]"
        >
          <svg
            viewBox="-3 -3 21 21"
            className="bg-ink text-paper size-7 shrink-0"
            aria-hidden="true"
          >
            <path d={FACILITY_PATHS[facility.kind]} fill="currentColor" />
          </svg>
          <span className="min-w-0 flex-1">
            {facility.name ?? FACILITY_NAMES[facility.kind]}
            <span className="text-soft block text-[13px]">
              {facility.name && `${FACILITY_NAMES[facility.kind]}. `}
              {distance > 60 ? `${f.length(distance, units)} off the trail` : "On the trail"}
              {facility.kind === "spring" && facility.drinkable !== true && ". Treat the water"}
            </span>
          </span>
          <span className="tabular text-soft">{f.length(along, units)}</span>
        </li>
      ))}
    </ul>
  );
}
