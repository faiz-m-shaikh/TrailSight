import type { Plan } from "@/core/plan";
import { describeSky, type Day } from "@/core/weather";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { SkyIcon } from "./parts";

export const VERDICT = {
  good: { title: "Good weather for it", tone: "bg-good" },
  prepare: { title: "Go prepared", tone: "bg-caution" },
  avoid: { title: "Pick another day", tone: "bg-stop" },
};

/** The week's weather as buttons. With plans, each day also shows how well it suits the hike. */
export function DayPicker({
  days,
  day,
  setPlan,
  plans,
}: {
  days: Day[];
  day: number;
  setPlan: (plan: { day: number }) => void;
  plans?: (Plan | null)[];
}) {
  const units = useSettings((state) => state.units);
  return (
    <div role="group" aria-label="Day" className="stagger grid grid-cols-7 gap-1">
      {days.map((date, index) => {
        const verdict = plans?.[index]?.suitability?.verdict;
        const { sky, label } = describeSky(date.code);
        const name = new Date(`${date.date}T12:00:00Z`).toLocaleDateString("en", {
          weekday: "short",
          timeZone: "UTC",
        });
        const outcome = plans && (verdict ? VERDICT[verdict].title : "not enough daylight");
        return (
          <button
            key={date.date}
            type="button"
            aria-pressed={index === day}
            aria-label={[name, label, outcome].filter(Boolean).join(", ")}
            onClick={() => setPlan({ day: index })}
            className="hover:bg-wash aria-pressed:bg-wash group flex flex-col items-center gap-0.5 rounded-2xl pt-2 pb-2 text-[13px]"
          >
            <span className="text-soft group-aria-pressed:text-ink group-aria-pressed:font-semibold">
              {index === 0 ? "Today" : name}
            </span>
            <SkyIcon
              sky={sky}
              className="size-7 transition-transform duration-300 group-hover:-translate-y-0.5"
            />
            <span className="tabular font-semibold">{f.temperature(date.high, units)}</span>
            {plans && (
              <span
                className={`mt-1 h-1.5 rounded-full transition-[width] duration-400 ease-(--ease-out) ${index === day ? "w-7" : "w-1.5"} ${verdict ? VERDICT[verdict].tone : "bg-line"}`}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
