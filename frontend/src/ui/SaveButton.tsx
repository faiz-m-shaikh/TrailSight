"use client";

import { Bookmark } from "lucide-react";

import { useApp } from "@/state/app";
import { isSame, useSettings, type Recent } from "@/state/settings";

/** Keeps a hike or place on the first page, for when the plan is not made yet. */
export function SaveButton({ seen }: { seen: Recent }) {
  const isSaved = useSettings(({ saved }) => saved.some((other) => isSame(other, seen)));
  const toggleSaved = useSettings((state) => state.toggleSaved);
  const notify = useApp((state) => state.notify);
  return (
    <button
      type="button"
      aria-pressed={isSaved}
      aria-label={isSaved ? "Remove from saved" : "Save for later"}
      title={isSaved ? "Remove from saved" : "Save for later"}
      onClick={() => {
        toggleSaved(seen);
        notify(isSaved ? "Removed from saved" : "Saved for later");
      }}
      className="bg-paper shadow-float aria-pressed:text-link absolute top-3 right-3 grid size-9 place-items-center rounded-full"
    >
      <Bookmark className="size-4" fill={isSaved ? "currentColor" : "none"} />
    </button>
  );
}
