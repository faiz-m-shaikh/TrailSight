"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { formatCoordinates } from "@/core/geo";
import { isUnnamed, type Place } from "@/core/place";
import { permitsFor } from "@/core/permits";
import type { Trail } from "@/core/trail";
import type { Day } from "@/core/weather";
import { usePick, type Closure } from "@/state/app";
import { useSettings } from "@/state/settings";
import { CheckFirst } from "./CheckFirst";
import { Conditions, Urgent } from "./Conditions";
import * as f from "./format";
import { Nearby } from "./Nearby";
import { Levels } from "./Levels";
import { OfficialWords } from "./OfficialWords";
import { ParkCard } from "./ParkCard";
import { Permits } from "./Permits";
import { Busy, Choice, Problem, Section } from "./parts";
import { PhotoHero } from "./Photos";
import { SaveButton } from "./SaveButton";
import { TrailList } from "./TrailList";
import { useFindings, type Site } from "./useFindings";
import {
  spotAt,
  useClosures,
  useForecast,
  useLevels,
  usePark,
  useSights,
  useTrailArea,
} from "./useHike";
import { DayPicker } from "./verdict";

const TABS = [
  ["forecast", "Forecast"],
  ["conditions", "Conditions"],
  ["trails", "Trails"],
  ["nearby", "Nearby"],
] as const;
type TabId = (typeof TABS)[number][0];

/** People open these to choose a trail, and everything else to see the weather there. */
const TRAILS_FIRST = new Set<Place["kind"]>(["park", "town", "trailhead", "trail", "range"]);

/** One shared list, because a new one each time would look like a change. */
const NO_TRAILS: Trail[] = [];

export function PlaceView({ place }: { place: Place }) {
  const { openPlace, day, setPlan, show } = usePick("openPlace", "day", "setPlan", "show");
  const [tab, setTab] = useState<TabId>(TRAILS_FIRST.has(place.kind) ? "trails" : "forecast");
  const forecast = useForecast(place);
  const levels = useLevels(place);
  const sights = useSights(place);
  const park = usePark(place).data ?? null;
  const date = forecast.data?.days[day].date;
  const { latitude, longitude, name } = place;
  const elevation = levels.data?.[0]?.elevation ?? forecast.data?.elevation ?? null;
  const site = useMemo((): Site => {
    const at = { latitude, longitude };
    return { at, line: spotAt(at), names: [name], elevation };
  }, [latitude, longitude, name, elevation]);
  const conditions = useFindings(site);
  const area = useTrailArea(place);
  const closures = useClosures(place, area.data?.trails ?? NO_TRAILS);
  useEffect(() => show({ closures }), [closures, show]);
  const isNamed = !isUnnamed(place);
  const about = sights.data?.find(({ title }) =>
    title.toLowerCase().includes(place.name.toLowerCase()),
  );
  return (
    <article aria-label={place.name}>
      <div className="relative">
        <PhotoHero name={isNamed ? place.name : null} at={place} />
        <button
          type="button"
          onClick={() => openPlace(null)}
          className="bg-paper shadow-float absolute top-3 left-3 flex min-h-9 items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-[14px] font-semibold"
        >
          <ArrowLeft className="size-4" /> Back
        </button>
        <SaveButton seen={{ ...place, trailId: null }} />
      </div>
      <header className="px-5 pt-5">
        <h2 className="text-[28px] leading-[1.1] font-semibold tracking-tight text-balance">
          {place.name}
        </h2>
        <p className="text-soft mt-1 first-letter:uppercase">
          {place.region || formatCoordinates(place)}
        </p>
        {about?.summary && (
          <p className="mt-3 text-[15px] leading-relaxed">
            {about.summary}{" "}
            <a
              href={about.url}
              target="_blank"
              rel="noreferrer"
              className="text-soft text-[13px] underline"
            >
              Wikipedia, CC BY-SA
            </a>
          </p>
        )}
      </header>
      {closures.length > 0 && <Closures closures={closures} onOpen={() => setTab("conditions")} />}
      <div className="px-5 pt-5">
        {forecast.data && <DayPicker days={forecast.data.days} day={day} setPlan={setPlan} />}
        {forecast.error && <Problem error={forecast.error} retry={() => void forecast.refetch()} />}
        <Urgent {...conditions} onOpen={() => setTab("conditions")} />
      </div>
      <div className="bg-paper sticky top-0 z-10 mt-4 px-5 py-2">
        <Choice label="About this place" value={tab} options={TABS} onChange={setTab} />
      </div>
      {tab === "forecast" && date && (
        <div className="fade-in">
          {levels.isPending && (
            <div className="px-5 py-5">
              <Busy>Working out the forecast from bottom to top</Busy>
            </div>
          )}
          {levels.error && (
            <div className="px-5 py-5">
              <Problem error={levels.error} retry={() => void levels.refetch()} />
            </div>
          )}
          {levels.data && <Levels levels={levels.data} date={date} />}
          <DayFigures day={forecast.data!.days[day]} timeZone={forecast.data!.timezone} />
          <OfficialWords at={place} date={date} />
        </div>
      )}
      {tab === "conditions" && (
        <div className="fade-in">
          <Conditions {...conditions} />
          <ParkCard at={place} />
          {park && <Permits permits={permitsFor(park, null, undefined)} park={park} />}
        </div>
      )}
      {tab === "nearby" && (
        <div className="fade-in">
          <Nearby at={place} goal={isNamed ? place.name : "this spot"} />
        </div>
      )}
      <div hidden={tab !== "trails"}>
        <TrailList place={place} />
      </div>
      <div className="px-5 pt-2 pb-6">
        <CheckFirst about={tab === "trails" ? "route" : tab} />
      </div>
    </article>
  );
}

const CLOSURES_SHOWN = 4;

/** What is closed right now, named and drawn in red on the map. */
function Closures({ closures, onOpen }: { closures: Closure[]; onOpen: () => void }) {
  const rest = closures.length - CLOSURES_SHOWN;
  return (
    <section aria-label="Closed" className="px-5 pt-4">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        <span className="bg-stop h-1 w-5 rounded-full" /> Closed, all or in part. In red on the map
      </h3>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {closures.slice(0, CLOSURES_SHOWN).map(({ name }) => (
          <li
            key={name}
            className="rounded-full bg-[color-mix(in_srgb,var(--color-stop)_12%,transparent)] px-3 py-1.5 text-[13px] font-semibold"
          >
            {name}
          </li>
        ))}
        {rest > 0 && <li className="text-soft px-1 py-1.5 text-[13px]">and {rest} more</li>}
      </ul>
      <button
        type="button"
        onClick={onOpen}
        className="text-link mt-1 min-h-9 text-[14px] font-semibold"
      >
        Read the park&apos;s notices
      </button>
    </section>
  );
}

/** The day at the place itself, for wherever there is no mountain to climb. */
function DayFigures({ day, timeZone }: { day: Day; timeZone: string }) {
  const units = useSettings((state) => state.units);
  const figures = [
    ["High and low", `${f.temperature(day.high, units)} / ${f.temperature(day.low, units)}`],
    ["Chance of rain or snow", f.percent(day.rainChance)],
    ["Strongest gusts", f.speed(day.gust, units)],
    ["Daylight", day.sunrise && day.sunset ? `${f.clock(day.sunrise, timeZone)} to ${f.clock(day.sunset, timeZone)}` : "–"],
  ]; // prettier-ignore
  return (
    <Section title="At this spot">
      <dl className="tabular grid grid-cols-2 gap-x-4 gap-y-3">
        {figures.map(([title, value]) => (
          <div key={title}>
            <dt className="text-soft text-[13px]">{title}</dt>
            <dd className="text-[16px] font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
