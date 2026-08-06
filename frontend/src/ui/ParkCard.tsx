"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";

import type { Coordinates } from "@/core/geo";
import { byUrgency, hoursOn, isUrgent, type Park } from "@/core/parks";
import type { Trail } from "@/core/trail";
import { isOld } from "@/data/parks";
import { Note, Section } from "./parts";
import { usePark } from "./useHike";
import { useNow } from "./useNow";
import { officialFor } from "./useOfficial";

const SHOWN_ALERTS = 6;
const SHOWN_CAMPGROUNDS = 4;

/** What the National Park Service itself says about a place or trail. Hidden outside of parks. */
export function ParkCard({ at, trail }: { at: Coordinates; trail?: Trail }) {
  const { data: park } = usePark(at);
  const now = useNow();
  if (!park) return null;
  const hike = trail ? officialFor(park, trail) : null;
  const today = new Date(now).toISOString().slice(0, 10);
  const center = park.centers.find(({ hours }) => hours[0] && hoursOn(hours[0], today));
  const facts: [string, string | null][] = [
    ["Today", center ? hoursOn(center.hours[0], today) : null],
    ["Time needed", hike?.duration || null],
    ["Pets", hike ? { yes: "Allowed", leashed: "On a leash", no: "Not allowed" }[hike.pets] : null],
  ]; // prettier-ignore
  return (
    <Section title={park.name}>
      <p className="text-soft -mt-2 mb-3 text-[13px]">
        Official information, National Park Service
      </p>
      <Alerts park={park} about={trail?.name} />
      {isOld(park, now) && (
        <p className="text-caution mb-3 text-[14px]">
          Last updated {park.updated.slice(0, 10)}. Ask the park about changes since then.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt className="text-soft text-[13px]">{name === "Today" ? center!.name : name}</dt>
                <dd className="text-[16px] font-semibold">{value}</dd>
              </div>
            ),
        )}
      </dl>
      {hike && <p className="mt-4 text-[15px] leading-relaxed">{hike.about}</p>}
      {!trail && park.campgrounds.length > 0 && <Campgrounds park={park} />}
    </Section>
  );
}

function Alerts({ park, about }: { park: Park; about: string | undefined }) {
  const [all, setAll] = useState(false);
  const alerts = byUrgency(park.alerts, about);
  if (alerts.length === 0) {
    return <p className="mb-4 text-[15px]">The park has no closures or warnings posted.</p>;
  }
  return (
    <div className="mb-4">
      <ul className="space-y-2">
        {alerts.slice(0, all ? undefined : SHOWN_ALERTS).map((alert) => (
          <li key={alert.title} className="rise">
            <details className="bg-wash group rounded-2xl">
              <summary className="flex list-none items-start gap-3 px-4 py-3 text-[15px] leading-snug font-semibold [&::-webkit-details-marker]:hidden">
                <span
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${isUrgent(alert) ? "bg-stop" : alert.category === "Caution" ? "bg-caution" : "bg-soft"}`}
                />
                <span className="min-w-0 flex-1">
                  {alert.title}
                  <span className="text-soft block text-[12px] font-normal">
                    {alert.category === "Park Closure" ? "Closure" : alert.category}
                  </span>
                </span>
                <ChevronDown className="text-soft mt-1 size-4 shrink-0 transition-transform duration-300 group-open:rotate-180" />
              </summary>
              <div className="px-4 pb-3 pl-9 text-[14px] leading-relaxed">
                <p>{alert.text}</p>
              </div>
            </details>
          </li>
        ))}
      </ul>
      {alerts.length > SHOWN_ALERTS && !all && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="text-link mt-2 min-h-9 text-[14px] font-semibold"
        >
          Show {alerts.length - SHOWN_ALERTS} more
        </button>
      )}
    </div>
  );
}

function Campgrounds({ park }: { park: Park }) {
  return (
    <div className="mt-5">
      <h4 className="text-[15px] font-semibold">Campgrounds in the park</h4>
      <ul className="divide-line mt-1 divide-y">
        {park.campgrounds.slice(0, SHOWN_CAMPGROUNDS).map((camp) => (
          <li key={camp.name} className="flex items-center gap-3 py-2.5 text-[15px]">
            <span className="min-w-0 flex-1">
              {camp.name}
              <span className="text-soft block text-[13px]">
                {[
                  camp.sites > 0 && `${camp.sites} sites`,
                  camp.fees[0] && `from $${Math.round(Number(camp.fees[0].cost))} a night`,
                  camp.firstCome > 0 && `${camp.firstCome} first come, first served`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </span>
            {camp.reserve && <span className="text-soft text-[13px]">Bookable</span>}
          </li>
        ))}
      </ul>
      <Note>
        Prices and sites come from the park and can change. Bookable sites are on recreation.gov.
      </Note>
    </div>
  );
}
