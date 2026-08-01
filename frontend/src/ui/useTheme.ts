"use client";

import { useEffect, useSyncExternalStore } from "react";

import { useSettings } from "@/state/settings";

/** What is on the screen, once "auto" is worked out. */
export type Theme = "light" | "dark";

const darkQuery = () => matchMedia("(prefers-color-scheme: dark)");

/** Puts the chosen appearance, or that of the device, on the page. */
export function useTheme(): Theme {
  const chosen = useSettings((state) => state.theme);
  const system = useSyncExternalStore(
    (listener) => {
      const query = darkQuery();
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => (darkQuery().matches ? "dark" : "light"),
    () => "light" as const,
  );
  const theme = chosen === "auto" ? system : chosen;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}
