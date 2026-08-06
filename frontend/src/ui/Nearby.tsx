"use client";

import { BedDouble, ShoppingBasket, SquareParking, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { boundsOf, toPosition, type Coordinates } from "@/core/geo";
import { PARKING_REACH_M, type NearbyGroup, type NearbyPlace } from "@/data/nearby";
import { usePick } from "@/state/app";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Busy, Choice, Note, Problem, Section } from "./parts";
import { useNearby } from "./useHike";

const GROUPS: [NearbyGroup, string][] = [
  ["parking", "Parking"],
  ["stay", "Stay"],
  ["supplies", "Food and fuel"],
];
const ICONS: Record<NearbyGroup, LucideIcon> = {
  parking: SquareParking,
  stay: BedDouble,
  supplies: ShoppingBasket,
};
const NOTHING: Record<NearbyGroup, string> = {
  parking: "No public parking",
  stay: "No place to stay",
  supplies: "No shop, fuel or place to eat",
};

/** Where to park, sleep and shop. */
export function Nearby({
  at,
  goal,
}: {
  at: Coordinates;
  /** What it is near, such as "the trailhead". */
  goal: string;
}) {
  const [group, setGroup] = useState<NearbyGroup>("parking");
  const { show, moveCamera } = usePick("show", "moveCamera");
  const units = useSettings((state) => state.units);
  const nearby = useNearby(at);
  const own = useMemo(
    () =>
      (nearby.data?.places ?? [])
        .filter((place) => place.group === group)
        .sort((a, b) => a.away - b.away),
    [nearby.data, group],
  );
  useEffect(() => show({ nearby: own }), [own, show]);
  useEffect(() => () => show({ nearby: [] }), [show]);
  return (
    <>
      <Section title={`Around ${goal}`}>
        <Choice label="What to look for" value={group} options={GROUPS} onChange={setGroup} />
        <div className="mt-3">
          {nearby.isPending && <Busy>Looking around</Busy>}
          {nearby.error && <Problem error={nearby.error} retry={() => void nearby.refetch()} />}
          {nearby.data && own.length === 0 && (
            <p className="text-[15px]">
              {NOTHING[group]} is mapped within{" "}
              {f.length(group === "parking" ? PARKING_REACH_M : nearby.data.reach, units)}.
            </p>
          )}
          <ul className="divide-line divide-y">
            {own.map((place) => (
              <Row
                key={place.id}
                place={place}
                onOpen={() => moveCamera({ fit: boundsOf([[place.position, toPosition(at)]]) })}
              />
            ))}
          </ul>
        </div>
        <div className="mt-3">
          <Note>
            {nearby.data && `Within ${f.length(nearby.data.reach, units)}. `}
            Distances are in a straight line, so the way by road is longer. Places come from
            OpenStreetMap{group === "parking" && " and the park service"}, so check that they are
            open.
          </Note>
        </div>
      </Section>
    </>
  );
}

function Row({ place, onOpen }: { place: NearbyPlace; onOpen: () => void }) {
  const units = useSettings((state) => state.units);
  const Icon = ICONS[place.group];
  const { name, kind, away, facts, about, phone } = place;
  return (
    <li className="py-1">
      <button
        type="button"
        onClick={onOpen}
        className="hover:bg-wash -mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-2xl px-2 py-2 text-left"
      >
        <span className="bg-wash grid size-10 shrink-0 place-items-center rounded-full">
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[15px] font-semibold">{name}</strong>
          <span className="text-soft block text-[13px]">
            {[name === kind ? null : kind, ...facts].filter(Boolean).join(", ") || "Public"}
          </span>
        </span>
        <span className="tabular shrink-0 text-right text-[15px] font-semibold">
          {f.length(away, units)}
          <span className="text-soft block text-[12px] font-normal">away</span>
        </span>
      </button>
      {(about || phone) && (
        <p className="text-soft pb-1.5 pl-[52px] text-[13px] leading-snug">
          {about}
          {phone && (
            <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="text-link font-semibold">
              {phone}
            </a>
          )}
        </p>
      )}
    </li>
  );
}
