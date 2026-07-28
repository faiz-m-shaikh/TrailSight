"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";

import { PACE_LIMITS, PACES, type Pace } from "@/core/hike";
import { PLACE_KINDS, type Place } from "@/core/place";

export type Units = "metric" | "imperial";
export type Theme = "auto" | "light" | "dark";

const recentSchema = z.object({
  /** Present for trails: the OpenStreetMap id that opens it again. */
  trailId: z.string().nullable(),
  name: z.string(),
  region: z.string(),
  kind: z.enum(PLACE_KINDS),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type Recent = z.infer<typeof recentSchema>;

const within = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max);
const paceSchema: z.ZodType<Pace> = z.object({
  speed: within(PACE_LIMITS.speed),
  rest: within(PACE_LIMITS.rest),
  stop: within(PACE_LIMITS.stop),
});

const storedSchema = z
  .object({
    units: z.enum(["metric", "imperial"]),
    theme: z.enum(["auto", "light", "dark"]),
    recent: z.array(recentSchema),
    saved: z.array(recentSchema),
    pace: paceSchema,
  })
  .partial();

const [MAX_RECENT, MAX_SAVED] = [12, 100];

export const isSame = (a: Recent, b: Recent) => a.name === b.name && a.trailId === b.trailId;

/** Miles where people measure in miles, until someone chooses otherwise. */
function usualUnits(): Units {
  const region = new Intl.Locale(navigator.language).maximize().region ?? "";
  return ["US", "LR", "MM"].includes(region) ? "imperial" : "metric";
}

interface Settings {
  units: Units;
  theme: Theme;
  recent: Recent[];
  /** Hikes and places kept for later, latest first. */
  saved: Recent[];
  pace: Pace;
  setUnits: (units: Units) => void;
  setTheme: (theme: Theme) => void;
  setPace: (pace: Pace) => void;
  remember: (place: Place, trailId?: string) => void;
  forget: () => void;
  /** Saves a hike or place, or takes it off the list again. */
  toggleSaved: (seen: Recent) => void;
}

/** Kept in this browser until the visitor clears it. Nothing is sent anywhere. */
export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      units: "metric",
      theme: "auto",
      recent: [],
      saved: [],
      pace: PACES.steady,
      setUnits: (units) => set({ units }),
      setTheme: (theme) => set({ theme }),
      setPace: (pace) => set({ pace }),
      remember: ({ name, region, kind, latitude, longitude }, trailId) =>
        set(({ recent }) => {
          const seen = { trailId: trailId ?? null, name, region, kind, latitude, longitude };
          const others = recent.filter((r) => r.name !== name || r.trailId !== seen.trailId);
          return { recent: [seen, ...others].slice(0, MAX_RECENT) };
        }),
      forget: () => set({ recent: [] }),
      toggleSaved: (seen) =>
        set(({ saved }) => ({
          saved: saved.some((other) => isSame(other, seen))
            ? saved.filter((other) => !isSame(other, seen))
            : [seen, ...saved].slice(0, MAX_SAVED),
        })),
    }),
    {
      name: "trailsight",
      // Restored after the first render, which has to match the published HTML.
      skipHydration: true,
      merge: (stored, current) => {
        const regional = { ...current, units: usualUnits() };
        const parsed = storedSchema.safeParse(stored);
        return parsed.success ? { ...regional, ...parsed.data } : regional;
      },
    },
  ),
);
