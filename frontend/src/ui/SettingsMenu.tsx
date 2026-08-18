"use client";

import { Settings } from "lucide-react";
import { useRef, useState } from "react";

import { useApp } from "@/state/app";
import { useSettings, type Theme, type Units } from "@/state/settings";
import { Choice } from "./parts";
import { TermsLink } from "./TermsLink";
import { useDismiss } from "./useDismiss";

/** Units and appearance. Opens over the map, so it never covers the search or the panel. */
export function SettingsMenu() {
  const { units, setUnits, theme, setTheme } = useSettings();
  const setTab = useApp((state) => state.setTab);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(box, open, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Settings"
        title="Settings"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="bg-paper shadow-float hover:bg-wash grid size-12 place-items-center rounded-full"
      >
        <Settings
          className={`size-5 transition-transform duration-500 ${open ? "rotate-90" : ""}`}
        />
      </button>
      {open && (
        <section
          aria-label="Settings"
          className="bg-paper shadow-panel pop absolute top-0 right-14 w-[264px] space-y-3 rounded-3xl p-3.5"
        >
          <Choice<Units>
            label="Units"
            value={units}
            onChange={setUnits}
            options={[
              ["metric", "km, °C"],
              ["imperial", "miles, °F"],
            ]}
          />
          <Choice<Theme>
            label="Appearance"
            value={theme}
            onChange={setTheme}
            options={[
              ["auto", "Auto"],
              ["light", "Light"],
              ["dark", "Dark"],
            ]}
          />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setTab("sources");
            }}
            className="hover:bg-wash flex min-h-10 w-full items-center rounded-xl px-2 text-left text-[14px] font-semibold"
          >
            About and sources
          </button>
          <TermsLink className="hover:bg-wash -mt-2! flex min-h-10 items-center rounded-xl px-2 text-[14px] font-semibold" />
        </section>
      )}
    </div>
  );
}
