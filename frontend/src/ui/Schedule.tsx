"use client";

import { waterNeeded } from "@/core/hike";
import type { Plan } from "@/core/plan";
import { describeSky, extent } from "@/core/weather";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { Section, SkyIcon } from "./parts";

/** Where someone will be hour by hour, and in what weather. */
export function Schedule({ plan, timeZone }: { plan: Plan; timeZone: string }) {
  const units = useSettings((state) => state.units);
  const warmest = extent(plan.stops.map((stop) => stop.hour?.temperature ?? null))?.[1] ?? null;
  const litres = waterNeeded(plan.hours, warmest);
  return (
    <Section title="Hour by hour on the trail">
      <table className="tabular w-full text-[14px]">
        <thead className="text-soft text-left text-[13px]">
          <tr>
            <th className="font-normal">When</th>
            <th className="font-normal">Where</th>
            <th className="font-normal">Sky</th>
            <th className="text-right font-normal">Temp</th>
            <th className="text-right font-normal">Gusts</th>
          </tr>
        </thead>
        <tbody>
          {plan.stops.map((stop) => (
            <tr key={stop.hours} className="border-line border-t">
              <td className="py-2 font-semibold">{f.clock(stop.time, timeZone)}</td>
              <td>
                {stop.label ?? f.length(stop.point.along, units)}
                <span className="text-soft block text-[13px]">
                  {f.height(stop.point.elevation, units)}
                </span>
              </td>
              <td>
                <span title={describeSky(stop.hour?.code ?? null).label}>
                  <SkyIcon sky={describeSky(stop.hour?.code ?? null).sky} className="size-6" />
                </span>
              </td>
              <td className="text-right">{f.temperature(stop.hour?.temperature, units)}</td>
              <td className="text-right">{f.speed(stop.hour?.gust, units)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[15px]">
        Carry about <strong>{f.litres(litres, units)}</strong> of water each.
        {plan.turnAround && (
          <>
            {" "}
            If you are not at the far end by{" "}
            <strong className="tabular">{f.clock(plan.turnAround, timeZone)}</strong>, turn back to
            be out before dark.
          </>
        )}
      </p>
    </Section>
  );
}
