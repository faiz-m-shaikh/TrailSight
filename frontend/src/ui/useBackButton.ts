"use client";

import { useEffect, useRef } from "react";

import { useApp } from "@/state/app";
import { useComparison } from "@/state/comparison";
import { useRoute } from "@/state/route";
import { useTour } from "@/state/tour";

/** One step back, from whatever is open to what lies below it. False at the start page. */
function stepBack(): boolean {
  const { tab, setTab, trail, openTrail, place, openPlace } = useApp.getState();
  if (useTour.getState().tour) useTour.getState().stop();
  else if (useRoute.getState().drawing) useRoute.getState().stop();
  else if (useComparison.getState().open) useComparison.getState().setOpen(false);
  else if (tab !== "hike") setTab("hike");
  else if (trail) openTrail(null);
  else if (place) openPlace(null);
  else return false;
  return true;
}

/**
 * Lets the back button of the browser, or the swipe on a phone, go back inside the site instead of
 * leaving it. While something is open there is one entry in the history to catch it.
 */
export function useBackButton(isOpen: boolean): void {
  const hasEntry = useRef(false);
  const isOwnStep = useRef(false);
  useEffect(() => {
    if (isOpen && !hasEntry.current) {
      hasEntry.current = true;
      history.pushState(null, "");
    } else if (!isOpen && hasEntry.current) {
      // Back at the start by a button of the site, so the entry has done its work.
      hasEntry.current = false;
      isOwnStep.current = true;
      history.back();
    }
  }, [isOpen]);
  useEffect(() => {
    const onPop = () => {
      if (isOwnStep.current) {
        isOwnStep.current = false;
        return;
      }
      if (!hasEntry.current) return;
      hasEntry.current = false;
      if (!stepBack()) return;
      const { trail, place } = useApp.getState();
      if (trail || place || useComparison.getState().open || useTour.getState().tour) {
        hasEntry.current = true;
        history.pushState(null, "");
      }
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
}
