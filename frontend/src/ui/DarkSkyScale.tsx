"use client";

import { X } from "lucide-react";

import { NIGHT_COLORS } from "@/map/nightTiles";
import { usePick } from "@/state/app";

/** The Bortle scale below the map while light pollution is shown. */
export function DarkSkyScale() {
  const { showsDarkSky, setDarkSky } = usePick("showsDarkSky", "setDarkSky");
  if (!showsDarkSky) return null;
  // Each number stands in the middle of its colour.
  const stops = NIGHT_COLORS.map(
    (color, index) => `${color} ${((index + 0.5) / NIGHT_COLORS.length) * 100}%`,
  );
  return (
    <section aria-label="Dark sky" className="bg-paper shadow-float rise rounded-3xl px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[17px] leading-tight font-semibold">Dark sky</p>
          <p className="text-soft text-[13px]">
            Light pollution without the Moon. Tap to read a spot
          </p>
        </div>
        <button
          type="button"
          aria-label="Hide dark sky"
          onClick={() => setDarkSky(false)}
          className="hover:bg-wash -mr-2 grid size-10 shrink-0 place-items-center rounded-full"
        >
          <X className="size-5" />
        </button>
      </div>
      <div
        role="img"
        aria-label="Bortle scale, from 1 for the darkest sky to 9 for an inner city"
        className="mt-2"
      >
        <div
          className="h-3 rounded-full"
          style={{ backgroundImage: `linear-gradient(to right, ${stops.join(",")})` }}
        />
        <div className="tabular mt-1 grid grid-cols-9 text-center text-[13px] font-semibold">
          {NIGHT_COLORS.map((color, index) => (
            <span key={color}>{index + 1}</span>
          ))}
        </div>
        <div className="text-soft flex justify-between text-[12px]">
          <span>Milky Way, full of stars</span>
          <span>Bortle scale</span>
          <span>City glow, few stars</span>
        </div>
      </div>
    </section>
  );
}
