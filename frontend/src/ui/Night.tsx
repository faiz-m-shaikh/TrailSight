"use client";

import { useMemo } from "react";

import { auroraLevel, geomagneticLatitude, kpNeeded, scoreHour } from "@/core/aurora";
import { bortleClass, bestNightHour, nightHours, SKIES } from "@/core/nightSky";
import { moonLight, nightAt } from "@/core/sky";
import { HOUR_MS } from "@/core/weather";
import { useKp, useOvation } from "@/map/WeatherProvider";
import { usePick } from "@/state/app";
import * as f from "./format";
import { Section } from "./parts";
import { useDarkness, type Hike } from "./useHike";
import { useNow } from "./useNow";

const FARTHEST_KP = 9;

/** For whoever stays out late: how dark and clear the night after the hike gets. */
export function Night({ hike, day }: { hike: Hike; day: number }) {
  const { at } = hike;
  const now = useNow();
  const { setWeather, setDarkSky } = usePick("setWeather", "setDarkSky");
  const forecast = hike.forecast;
  const evening = forecast?.days[day]?.sunset ?? null;
  const darkness = useDarkness(at);
  const isPossible = kpNeeded(geomagneticLatitude(at)) <= FARTHEST_KP;
  const [kp, ovation] = [useKp(isPossible), useOvation(isPossible)];
  const { latitude, longitude } = at;
  const lamps = darkness.data;
  const view = useMemo(() => {
    if (!forecast || !evening || lamps === undefined) return null;
    const place = { latitude, longitude };
    const night = nightAt(place, evening + HOUR_MS);
    const hours = nightHours(place, night, lamps, forecast.hours).filter(({ time }) => time > now - HOUR_MS); // prettier-ignore
    if (hours.length === 0) return null;
    return { best: bestNightHour(hours), hours, moon: moonLight(night.middle) };
  }, [forecast, evening, lamps, latitude, longitude, now]);
  if (!view || !forecast || lamps === undefined) return null;

  const { best, hours, moon } = view;
  const isHidden = best.cloud !== null && best.cloud > 80;
  const chances = !kp.data
    ? []
    : hours.flatMap(
        (hour) =>
          scoreHour(
            at,
            { ...hour, moonLit: moonLight(hour.time).lit },
            kp.data,
            ovation.data ?? null,
          )?.index ?? [],
      );
  const level = bortleClass(lamps);
  const figures: [string, string, string][] = [
    [
      "Best hour",
      isHidden ? "None" : f.clock(best.time, forecast.timezone),
      isHidden ? "Clouds all night" : "Darkest and clearest",
    ],
    ["Cloud", f.percent(best.cloud), "At that hour"],
    ["Darkness", `Bortle ${level}`, SKIES[level].name],
    ["Moon", `${Math.round(moon.lit * 100)}% lit`, moon.phase],
  ];
  return (
    <Section title="The night after">
      <dl className="tabular grid grid-cols-2 gap-x-4 gap-y-3">
        {figures.map(([name, value, detail]) => (
          <div key={name}>
            <dt className="text-soft text-[13px]">{name}</dt>
            <dd className="text-[16px] font-semibold">
              {value}
              <span className="text-soft block text-[13px] font-normal">{detail}</span>
            </dd>
          </div>
        ))}
      </dl>
      {chances.length > 0 && (
        <p className="mt-4 text-[15px]">
          Chance of aurora: <strong>{auroraLevel(Math.max(...chances)).toLowerCase()}</strong>.{" "}
          <button
            type="button"
            onClick={() => setWeather("aurora")}
            className="text-link font-semibold hover:underline"
          >
            Show the aurora map
          </button>
        </p>
      )}
      <button
        type="button"
        onClick={() => setDarkSky(true)}
        className="text-link mt-3 text-[15px] font-semibold hover:underline"
      >
        Show dark skies on the map
      </button>
    </Section>
  );
}
