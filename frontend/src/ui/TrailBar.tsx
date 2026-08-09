"use client";

import { Download, Play, Scale, Share } from "lucide-react";

import { toGpx, withHeights } from "@/core/gpx";
import { isOwnRoute, type Trail } from "@/core/trail";
import { waypointsAlong } from "@/core/waypoints";
import { useComparison } from "@/state/comparison";
import { useTour } from "@/state/tour";
import { downloadGpx } from "./download";
import { FACILITY_NAMES } from "./facilityNames";
import { IconButton } from "./parts";
import { shareRoute, shareTrail } from "./share";
import { useHike } from "./useHike";

/** What someone wants to do with an open trail, always in reach. */
export function TrailBar({ trail: opened }: { trail: Trail }) {
  const hike = useHike(opened);
  const { trail, route, profile, climb, plans, facilities } = hike;
  const comparison = useComparison();
  const startTour = useTour((state) => state.start);
  const isCompared = comparison.trails.some(({ id }) => id === trail.id);
  const total = hike.total ?? trail.length;
  const gpx = () => {
    const waypoints = waypointsAlong({
      route,
      profile: profile.data ?? [],
      shape: hike.shape,
      landmarks: facilities,
      names: FACILITY_NAMES,
      own: trail.points ?? [],
    });
    const [main, ...others] = [route, ...trail.lines.filter((line) => line.length > 1).slice(1)];
    return toGpx({
      name: trail.name,
      description: "Planned with TrailSight. Heights from Terrain Tiles.",
      segments: [
        withHeights(main, profile.data ?? []),
        ...(profile.data
          ? []
          : others.map((line) => line.map((position) => ({ position, elevation: null })))),
      ],
      waypoints,
    });
  };
  const facts = {
    length: total,
    gain: climb?.gain ?? null,
    hours: plans?.find((plan) => plan)?.hours ?? null,
  };
  // A route of one's own has no page to link to, so the route itself is sent.
  const isOwn = isOwnRoute(trail);
  return (
    <div className="rise border-line bg-paper flex items-center gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        disabled={!profile.data}
        onClick={() =>
          startTour({
            name: trail.name,
            line: route,
            profile: profile.data!,
            isReturn: hike.shape === "return",
          })
        }
        className="bg-accent text-accentink flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full text-[16px] font-semibold hover:bg-[#5dd3e5] disabled:opacity-50"
      >
        <Play className="size-5" fill="currentColor" /> Preview the trail
      </button>
      <IconButton
        name={isOwn ? "Share as a GPX file" : "Share"}
        onClick={() =>
          void (isOwn ? shareRoute(trail.name, gpx(), facts) : shareTrail(trail, route, facts))
        }
      >
        <Share />
      </IconButton>
      <IconButton name="Download GPX" onClick={() => downloadGpx(trail.name, gpx())}>
        <Download />
      </IconButton>
      <IconButton
        name={isCompared ? "Remove from comparison" : "Compare with other trails"}
        aria-pressed={isCompared}
        onClick={() => comparison.toggle(trail)}
      >
        <Scale />
      </IconButton>
    </div>
  );
}
