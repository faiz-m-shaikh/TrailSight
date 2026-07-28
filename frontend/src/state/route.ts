"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";

import type { Position } from "@/core/geo";
import type { Leg } from "@/data/routing";

export interface RoutePoint {
  id: string;
  position: Position;
  /** From search, or given by hand. */
  name: string | null;
  /** Names given by hand stay when the point moves. A name from search belongs to its place. */
  isOwnName?: boolean;
  /** Just placed, while the trail closest to it is being looked up. */
  isSettling?: boolean;
}

const pointSchema = z.object({
  id: z.string(),
  position: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  name: z.string().nullable(),
  isOwnName: z.boolean().optional(),
});
const storedSchema = z.object({
  points: z.array(pointSchema),
  title: z.string(),
});

interface RouteState {
  drawing: boolean;
  title: string;
  points: RoutePoint[];
  /** Earlier versions of the points, latest last. */
  past: RoutePoint[][];
  /** The way from each point to the next, as far as it is known. */
  legs: (Leg | null)[];

  start: () => void;
  stop: () => void;
  setTitle: (title: string) => void;
  setLegs: (legs: (Leg | null)[]) => void;
  /** Without an index, the point goes to the end. */
  add: (position: Position, name?: string | null, index?: number) => string | null;
  move: (id: string, position: Position) => void;
  rename: (id: string, name: string) => void;
  /** Puts a new point onto its trail, or takes it away again when there is none. */
  settle: (id: string, position: Position | null) => void;
  remove: (id: string) => void;
  swap: (index: number, other: number) => void;
  reverse: () => void;
  /** Go back to the first point. */
  closeLoop: () => void;
  clear: () => void;
  undo: () => void;
}

const MAX_UNDO = 60;
const MAX_POINTS = 60;
const newId = () => crypto.randomUUID();

/** A route someone is drawing. Kept on the device, so a reload does not lose it. */
export const useRoute = create<RouteState>()(
  persist(
    (set, get) => {
      const change = (update: (points: RoutePoint[]) => RoutePoint[]) =>
        set(({ points, past }) => {
          const next = update(points);
          return next === points ? {} : { points: next, past: [...past, points].slice(-MAX_UNDO) };
        });
      return {
        drawing: false,
        title: "",
        points: [],
        past: [],
        legs: [],
        start: () => set({ drawing: true }),
        stop: () => set({ drawing: false }),
        setTitle: (title) => set({ title }),
        setLegs: (legs) => set({ legs }),
        add: (position, name = null, index) => {
          if (get().points.length >= MAX_POINTS) return null;
          const point = { id: newId(), position, name, isSettling: true };
          change((points) => points.toSpliced(index ?? points.length, 0, point));
          return point.id;
        },
        settle: (id, position) =>
          set(({ points, past }) => {
            const settled = (list: RoutePoint[]) =>
              position
                ? list.map((point) =>
                    point.id === id ? { ...point, position, isSettling: undefined } : point,
                  )
                : list.filter((point) => point.id !== id);
            // Undo steps over the look-up, as if the point had always been on its trail.
            return { points: settled(points), past: past.map(settled) };
          }),
        move: (id, position) =>
          change((points) =>
            points.map((point) =>
              point.id === id
                ? { ...point, position, name: point.isOwnName ? point.name : null }
                : point,
            ),
          ),
        rename: (id, name) =>
          change((points) =>
            points.map((point) =>
              point.id === id ? { ...point, name: name.trim() || null, isOwnName: true } : point,
            ),
          ),
        remove: (id) => change((points) => points.filter((point) => point.id !== id)),
        swap: (index, other) =>
          change((points) =>
            points[index] && points[other]
              ? points.with(index, points[other]).with(other, points[index])
              : points,
          ),
        reverse: () => change((points) => points.toReversed()),
        closeLoop: () =>
          change((points) =>
            points.length < 2
              ? points
              : [...points, { ...points[0], id: newId(), name: points[0].name }],
          ),
        clear: () => change((points) => (points.length > 0 ? [] : points)),
        undo: () =>
          set(({ past }) =>
            past.length > 0 ? { points: past[past.length - 1], past: past.slice(0, -1) } : {},
          ),
      };
    },
    {
      name: "trailsight-route",
      skipHydration: true,
      partialize: ({ points, title }) => ({
        points: points.filter(({ isSettling }) => !isSettling),
        title,
      }),
      merge: (stored, current) => {
        const parsed = storedSchema.safeParse(stored);
        return parsed.success ? { ...current, ...parsed.data } : current;
      },
    },
  ),
);
