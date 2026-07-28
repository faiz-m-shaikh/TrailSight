"use client";

import { create } from "zustand";

import type { Trail } from "@/core/trail";

/** More would not fit side by side on a phone. */
export const MAX_COMPARED = 3;

interface ComparisonState {
  trails: Trail[];
  open: boolean;
  /** Adds a trail, or takes it out again. A fourth one replaces the oldest. */
  toggle: (trail: Trail) => void;
  setOpen: (open: boolean) => void;
  clear: () => void;
}

export const useComparison = create<ComparisonState>()((set) => ({
  trails: [],
  open: false,
  toggle: (trail) =>
    set(({ trails }) => {
      const others = trails.filter(({ id }) => id !== trail.id);
      const next = others.length < trails.length ? others : [...others, trail].slice(-MAX_COMPARED);
      return { trails: next, ...(next.length === 0 && { open: false }) };
    }),
  setOpen: (open) => set({ open }),
  clear: () => set({ trails: [], open: false }),
}));
