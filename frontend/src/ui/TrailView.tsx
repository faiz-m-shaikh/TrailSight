"use client";

import { ArrowLeft, ChevronRight, Ticket } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { isRequired } from "@/core/permits";
import { SHAPE_WORDS, isOwnRoute, type Trail } from "@/core/trail";
import { usePick } from "@/state/app";
import { useSettings } from "@/state/settings";
import { AlongTheWay } from "./AlongTheWay";
import { Answer } from "./Answer";
import { CheckFirst } from "./CheckFirst";
import { Conditions, Urgent } from "./Conditions";
import * as f from "./format";
import { Levels } from "./Levels";
import { Nearby } from "./Nearby";
import { Night } from "./Night";
import { OfficialWords } from "./OfficialWords";
import { Packing } from "./Packing";
import { ParkCard } from "./ParkCard";
import { Permits } from "./Permits";
import { Planner } from "./Planner";
import { Busy, Choice, Problem, Section } from "./parts";
import { PhotoHero } from "./Photos";
import { Profile } from "./Profile";
import { SaveButton } from "./SaveButton";
import { Schedule } from "./Schedule";
import { TakeItWithYou } from "./TakeItWithYou";
import { useFindings, useGroundFindings, type Site } from "./useFindings";
import { useClosures, useHike, type Hike } from "./useHike";
import { useOfficial } from "./useOfficial";
import { DayPicker } from "./verdict";

const TABS = [
  ["forecast", "Forecast"],
  ["conditions", "Conditions"],
  ["route", "Route"],
  ["plan", "Plan"],
  ["nearby", "Nearby"],
] as const;
type TabId = (typeof TABS)[number][0];

const MILE_M = 1609.344;

export function TrailView({ opened }: { opened: Trail }) {
  const hike = useHike(opened);
  const { trail, plans, climb, facilities, at, shape, total, forecast } = hike;
  const { day, setPlan, show, openTrail } = usePick("day", "setPlan", "show", "openTrail");
  const [tab, setTab] = useState<TabId>("forecast");
  const units = useSettings((state) => state.units);

  useEffect(() => show({ facilities }), [facilities, show]);
  const [longitude, latitude] = hike.route[0];
  useEffect(() => show({ trailhead: { longitude, latitude } }), [longitude, latitude, show]);
  const own = useMemo(() => [{ ...opened, lines: [hike.route] }], [opened, hike.route]);
  const closures = useClosures(at, own);
  useEffect(() => show({ closures }), [closures, show]);

  // In the evening there is no daylight left today, so start with the next day that works.
  const firstOpen = plans?.findIndex((candidate) => candidate !== null) ?? -1;
  const adjusted = useRef(false);
  useEffect(() => {
    if (adjusted.current || firstOpen < 0) return;
    adjusted.current = true;
    if (day === 0 && firstOpen > 0) setPlan({ day: firstOpen });
  }, [firstOpen, day, setPlan]);

  const plan = plans?.[day] ?? null;
  const date = forecast?.days[day].date;
  const ground = useGroundFindings(hike, day);
  const site = useMemo(
    (): Site => ({
      at: { longitude, latitude },
      line: hike.route,
      names: [opened.name, ...(trail.follows ?? [])],
      elevation: climb?.max ?? null,
    }),
    [longitude, latitude, hike.route, opened.name, trail.follows, climb?.max],
  );
  const conditions = useFindings(site, ground);
  const official = useOfficial(trail, at);
  const permit = official.permits.find(isRequired);
  const hasObstacles = conditions.findings.some(({ tone }) => tone === "stop");
  const tabsAt = useRef<HTMLDivElement>(null);
  const openTab = (next: TabId) => {
    setTab(next);
    tabsAt.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const miles = trail.known?.miles;
  const hours = plans?.find((candidate) => candidate)?.hours ?? trail.known?.hours ?? null;
  const follows = trail.follows?.slice(0, MOST_FOLLOWED) ?? [];
  const problem = hike.profile.error ?? hike.weather.error;
  return (
    <article aria-label={trail.name}>
      <div className="relative">
        <PhotoHero
          name={trail.known?.photo ?? trail.follows?.[0] ?? trail.name}
          at={at}
          first={trail.known?.picture}
        />
        <button
          type="button"
          onClick={() => openTrail(null)}
          className="bg-paper shadow-float absolute top-3 left-3 flex min-h-9 items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-[14px] font-semibold"
        >
          <ArrowLeft className="size-4" /> Back
        </button>
        {!isOwnRoute(opened) && (
          <SaveButton
            seen={{
              trailId: opened.id,
              name: opened.name,
              region: opened.known?.area ?? "",
              kind: "trail",
              latitude,
              longitude,
            }}
          />
        )}
      </div>
      <header className="px-5 pt-5">
        <h2 className="text-[27px] leading-[1.15] font-semibold tracking-tight text-balance">
          {trail.name}
        </h2>
        <dl className="tabular mt-3 grid grid-cols-4 gap-2">
          {[
            ["Distance", f.length(miles ? miles * MILE_M : total, units), SHAPE_WORDS[shape]],
            ["Climb", f.height(climb?.gain, units), "in all"],
            ["Time", hours === null ? "–" : f.duration(hours), "with breaks"],
            ["Top", f.height(climb?.max, units), "highest point"],
          ].map(([name, value, detail]) => (
            <div key={name}>
              <dt className="text-soft text-[12px]">{name}</dt>
              <dd className="text-[17px] leading-tight font-semibold whitespace-nowrap">
                {value}
                <span className="text-soft block text-[12px] font-normal">{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
        {hike.profile.data && (
          <div className="mt-3">
            <Profile points={hike.profile.data} height={72} isPlain />
          </div>
        )}
        {trail.known?.source && (
          <p className="text-soft mt-0.5 text-[13px]">
            Distance as published by whoever manages the trail
          </p>
        )}
        {follows.length > 0 && (
          <p className="mt-2 text-[14px] leading-snug">
            Follows {follows.join(", ")}
            {trail.follows!.length > follows.length &&
              ` and ${trail.follows!.length - follows.length} more`}
            .
          </p>
        )}
        {hike.isRemote && (
          <p className="text-soft mt-2 text-[14px] leading-snug">
            No road leads to either end. The way to the start comes on top.
          </p>
        )}
      </header>
      <div className="px-5 pt-4">
        {(hike.profile.isPending || hike.weather.isPending) && !problem && (
          <Busy>Reading the terrain and forecast along the trail</Busy>
        )}
        {problem && (
          <Problem
            error={problem}
            retry={() =>
              void (hike.profile.error ? hike.profile.refetch() : hike.weather.refetch())
            }
          />
        )}
        {plans && forecast && (
          <>
            <DayPicker days={forecast.days} day={day} setPlan={setPlan} plans={plans} />
            <Answer plan={plan} hike={hike} hasObstacles={hasObstacles} />
          </>
        )}
        <Urgent {...conditions} onOpen={() => openTab("conditions")} />
        {permit && (
          <button
            type="button"
            onClick={() => openTab("plan")}
            className="rise mt-2 flex w-full items-center gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--color-caution)_16%,transparent)] px-4 py-3 text-left text-[15px] leading-snug font-semibold"
          >
            <Ticket className="size-5 shrink-0" />
            <span className="min-w-0 flex-1">{permit.title}</span>
            <ChevronRight className="size-5 shrink-0" />
          </button>
        )}
      </div>

      <div ref={tabsAt} className="bg-paper sticky top-0 z-10 mt-5 px-5 py-2">
        <Choice label="About this hike" value={tab} options={TABS} onChange={openTab} />
      </div>
      <div key={tab} className="fade-in min-h-[60dvh] pb-6">
        {tab === "forecast" && date && (
          <>
            <Levels levels={hike.weather.data?.levels ?? []} date={date} />
            <OfficialWords at={site.at} date={date} />
            <Night hike={hike} day={day} />
          </>
        )}
        {tab === "conditions" && (
          <>
            <Conditions {...conditions} />
            <ParkCard at={site.at} trail={trail} />
          </>
        )}
        {tab === "route" && (
          <>
            {hike.profile.data && climb && <ClimbSection hike={hike} />}
            <AlongTheWay hike={hike} />
          </>
        )}
        {tab === "plan" && (
          <>
            <Permits permits={official.permits} park={official.park} isTrail />
            <Planner hike={hike} plan={plan} />
            {plan && forecast && <Schedule plan={plan} timeZone={forecast.timezone} />}
            <Packing hike={hike} {...official} />
            <TakeItWithYou hike={hike} plan={plan} />
          </>
        )}
        {tab === "nearby" && <Nearby at={at} goal="the trailhead" />}
        <div className="px-5 pt-2">
          <CheckFirst about={tab} />
        </div>
      </div>
    </article>
  );
}

const MOST_FOLLOWED = 4;

function ClimbSection({ hike }: { hike: Hike }) {
  const units = useSettings((state) => state.units);
  const climb = hike.climb!;
  const figures = [
    ["Up", f.height(climb.gain, units)],
    ["Down", f.height(climb.loss, units)],
    ["Highest", f.height(climb.max, units)],
    ["Steepest", `${Math.round(climb.steepest)}%`],
  ];
  return (
    <Section title="Climb">
      <Profile points={hike.profile.data!} />
      <dl className="tabular mt-3 grid grid-cols-4 gap-2 text-[15px]">
        {figures.map(([name, value]) => (
          <div key={name}>
            <dt className="text-soft text-[13px]">{name}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
