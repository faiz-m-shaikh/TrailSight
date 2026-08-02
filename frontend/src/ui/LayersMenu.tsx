"use client";

import {
  CloudRain, Layers, Snowflake, Sparkles, Thermometer, MoonStar, Wind, type LucideIcon,
} from "lucide-react"; // prettier-ignore
import { useRef, useState } from "react";

import { VIEWS, VIEW_IDS, type ViewId } from "@/map/views";
import { usePick } from "@/state/app";
import { useDismiss } from "./useDismiss";

const ICONS: Record<ViewId, LucideIcon> = {
  rain: CloudRain, wind: Wind, temperature: Thermometer, snow: Snowflake, aurora: Sparkles,
}; // prettier-ignore

/** What can be laid over the map. What concerns land and safety is always there. */
export function LayersMenu() {
  const { weather, setWeather, showsDarkSky, setDarkSky } = usePick("weather", "setWeather", "showsDarkSky", "setDarkSky"); // prettier-ignore
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  const tile = "bg-wash hover:bg-line aria-pressed:bg-accent aria-pressed:text-accentink flex h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl text-[12px] font-semibold [&_svg]:size-5"; // prettier-ignore
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Weather and night sky"
        title="Weather and night sky"
        aria-expanded={open}
        aria-pressed={Boolean(weather) || showsDarkSky}
        onClick={() => setOpen(!open)}
        className="bg-paper shadow-float hover:bg-wash aria-pressed:bg-accent aria-pressed:text-accentink grid size-12 place-items-center rounded-full"
      >
        <Layers className="size-5" />
      </button>
      {open && (
        <section
          aria-label="Weather and night sky"
          className="bg-paper shadow-panel pop absolute top-0 right-14 grid w-[min(258px,calc(100vw-84px))] grid-cols-3 gap-1.5 rounded-3xl p-2.5 max-md:[@media(height>=640px)]:-top-16"
        >
          {VIEW_IDS.map((id) => {
            const Icon = ICONS[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={weather === id}
                onClick={() => {
                  setWeather(weather === id ? null : id);
                  setOpen(false);
                }}
                className={tile}
              >
                <Icon /> {VIEWS[id].name}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={showsDarkSky}
            onClick={() => {
              setDarkSky(!showsDarkSky);
              setOpen(false);
            }}
            className={tile}
          >
            <MoonStar /> Dark sky
          </button>
        </section>
      )}
    </div>
  );
}
