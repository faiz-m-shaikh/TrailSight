"use client";

import { Wind } from "lucide-react";

import { PARTS, freezingLevel, hoursOfPart, weatherIn, type Level } from "@/core/levels";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Note, Section, SkyIcon } from "./parts";

const [WORTH_SNOW_CM, WORTH_RAIN_MM, WORTH_GUST_KMH] = [1.3, 0.3, 10];

/** The forecast for the top, the middle and the foot of a mountain, side by side. */
export function Levels({ levels, date }: { levels: Level[]; date: string }) {
  const units = useSettings((state) => state.units);
  if (levels.length === 0) return null;
  const freezing = freezingLevel(levels[0].forecast, date);
  const [top, base] = [levels[0], levels[levels.length - 1]];
  const summit = levels.find(({ isSummit }) => isSummit);
  return (
    <Section title={summit ? `${summit.name} to ${base.name.toLowerCase()}` : "Top to bottom"}>
      <table className="tabular w-full table-fixed border-separate border-spacing-1 text-center">
        <thead className="text-soft text-[13px]">
          <tr>
            <th className="w-[76px]">
              <span className="sr-only">Height</span>
            </th>
            {PARTS.map(({ name }) => (
              <th key={name} className="font-normal">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {levels.map(({ name, isSummit, elevation, forecast }) => (
            <tr key={name}>
              <th
                scope="row"
                className="text-left align-middle text-[14px] leading-tight font-semibold"
              >
                {name}
                <span className="text-soft block text-[12px] font-normal">
                  {f.height(elevation, units)}
                </span>
              </th>
              {PARTS.map((part) => {
                const weather = weatherIn(hoursOfPart(forecast, date, part), isSummit);
                if (!weather) return <td key={part.name}>–</td>;
                const { sky, label, temperature, feelsLike, wind, gust, snow, rain } = weather;
                const isWarmPart = part.name !== "Night";
                return (
                  <td key={part.name} className="bg-wash rounded-2xl px-1 py-2.5 align-top">
                    <span title={label} className="flex items-center justify-center gap-1">
                      <SkyIcon sky={sky} className="size-6" />
                      <strong className="text-[18px] leading-none font-semibold">
                        {f.temperature(temperature?.[isWarmPart ? 1 : 0], units)}
                      </strong>
                    </span>
                    <span className="text-soft mt-1 block text-[12px]">
                      feels {f.temperature(feelsLike, units)}
                    </span>
                    <span className="mt-1 flex items-center justify-center gap-1 text-[12px] font-semibold">
                      <Wind className="size-3" aria-label="Wind" /> {f.speed(wind, units)}
                    </span>
                    {(gust ?? 0) > (wind ?? 0) + WORTH_GUST_KMH && (
                      <span className="text-soft block text-[12px]">
                        gusts {f.speed(gust, units)}
                      </span>
                    )}
                    {snow >= WORTH_SNOW_CM && (
                      <span className="text-link block text-[12px] font-semibold">
                        {f.depth(snow, units)} snow
                      </span>
                    )}
                    {rain >= WORTH_RAIN_MM && (
                      <span className="text-link block text-[12px] font-semibold">
                        {f.rain(rain, units)} rain
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {freezing && (
        <p className="mt-3 text-[15px]">
          {freezing[1] < base.elevation ? (
            "Below freezing from bottom to top, all day."
          ) : (
            <>
              Freezing level{" "}
              <strong className="tabular">
                {freezing[1] - freezing[0] < 150
                  ? `around ${f.height(freezing[1], units)}`
                  : `${f.height(freezing[0], units)} to ${f.height(freezing[1], units)}`}
              </strong>
              {freezing[0] > top.elevation ? ", above the top all day." : ". Expect ice above it."}
            </>
          )}
        </p>
      )}
      <div className="mt-2">
        <Note>
          {summit &&
            "Summit wind is that of the open air at that height, or the official one where that is stronger. "}
          Computed for each height from the models of the national weather services.
        </Note>
      </div>
    </Section>
  );
}
