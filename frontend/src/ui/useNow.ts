"use client";

import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const currentMinute = () => Math.floor(Date.now() / MINUTE) * MINUTE;

function subscribe(update: () => void): () => void {
  const timer = setInterval(update, 10_000);
  return () => clearInterval(timer);
}

/** The time, to the minute. Components that use it update as minutes pass. */
export const useNow = () => useSyncExternalStore(subscribe, currentMinute, () => 0);
