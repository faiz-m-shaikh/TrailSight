"use client";

import { useQuery } from "@tanstack/react-query";
import { Scale } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { closureOf } from "@/core/closures";
import { isUrgent, officialHike } from "@/core/parks";
import type { Place } from "@/core/place";
import { OFFICIAL_BONUS, isNamesake, trailFame } from "@/core/popularity";
import type { Difficulty } from "@/core/trail";
import { hikesNear, isKnownHike } from "@/data/hikes";
import { climbingRoutes, isWalk, walksFrom } from "@/data/walks";
import { usePick } from "@/state/app";
import { useComparison } from "@/state/comparison";
import { useSettings } from "@/state/settings";
import * as f from "./format";
import { matchTrail, openTrail } from "./openTrail";
import { Busy, Note, Problem } from "./parts";
import { usePark, useSights, useTrailArea } from "./useHike";

const REACH_M = 8000;

/** The trails around a place, best known first. Also puts them on the map. */
export function TrailList({ place }: { place: Place }) {
  const { show } = usePick("show");
  const comparison = useComparison();
  const compared = new Set(comparison.trails.map(({ id }) => id));
  const units = useSettings((state) => state.units);
  const area = useTrailArea(place);
  const sights = useSights(place);
  const park = usePark(place);
  const { latitude, longitude } = place;
  const famous = useQuery({
    queryKey: ["hikes-near", latitude, longitude],
    queryFn: () => hikesNear({ latitude, longitude }, REACH_M),
    staleTime: Infinity,
  });
  // Where trails have no names, the paths themselves are followed to the sights around.
  const walks = useQuery({
    queryKey: ["walks", latitude, longitude, place.name],
    queryFn: () => walksFrom(place),
    staleTime: Infinity,
  });
  // Climbing routes are mapped as trails too. High up, each is checked before it is listed.
  const climbs = useQuery({
    queryKey: ["climbs", latitude, longitude, area.data?.trails.length],
    queryFn: () => climbingRoutes(area.data!.trails),
    enabled: Boolean(area.data?.trails.length),
    staleTime: Infinity,
  });
  const alerts = useMemo(() => (park.data?.alerts ?? []).filter(isUrgent), [park.data]);
  const [name, setName] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [longest, setLongest] = useState(0);

  const trails = useMemo(() => {
    const known = sights.data ?? [];
    const whole = (famous.data ?? []).map((trail) => ({
      trail, length: trail.known.length, fame: Infinity, sight: null, official: false, namesake: 2,
    })); // prettier-ignore
    const mapped = (area.data?.trails ?? [])
      .filter((trail) => trail.length > 250 && !climbs.data?.has(trail.id))
      .map((trail) => ({
        trail,
        length: trail.length,
        ...trailFame(trail, known),
        official: Boolean(park.data && officialHike(park.data.hikes, trail)),
        namesake: Number(isNamesake(trail, place.name)),
      }))
      .sort(
        (a, b) =>
          b.namesake - a.namesake ||
          b.fame + (b.official ? OFFICIAL_BONUS : 0) - a.fame - (a.official ? OFFICIAL_BONUS : 0) ||
          b.trail.length - a.trail.length,
      );
    const unnamed = (walks.data ?? []).map((trail) => ({
      trail, length: 2 * trail.length, fame: 0, sight: null, official: false, namesake: 0,
    })); // prettier-ignore
    return [...whole, ...mapped, ...unnamed];
  }, [famous.data, walks.data, climbs.data, area.data, sights.data, park.data, place.name]);
  const shown = trails.filter(
    ({ trail, length }) =>
      trail.name.toLowerCase().includes(name.toLowerCase()) &&
      (!difficulty || trail.facts.difficulty === difficulty) &&
      (!longest || length <= longest * 1000),
  );
  const key = shown.map(({ trail }) => trail.id).join();
  useEffect(() => {
    const ids = new Set(key.split(",").slice(0, 80));
    show({ trails: trails.map(({ trail }) => trail).filter(({ id }) => ids.has(id)) });
  }, [key, trails, show]);

  // A trail picked in search, or a path clicked on the map, opens straight away.
  const opened = useRef(false);
  useEffect(() => {
    if (place.kind !== "trail" || opened.current || !area.data) return;
    opened.current = true;
    const match = matchTrail(area.data.trails, place);
    // Back leads to where the search began. The place itself would only open the trail again.
    if (match) openTrail(match, true);
  }, [place, area.data]);

  const isPending = area.isPending && shown.length === 0;
  const select = "h-10 rounded-xl bg-wash px-2.5 text-[15px]";
  return (
    <section aria-label="Trails" className="px-5 pt-3 pb-8">
      <h3 className="text-[19px] font-semibold">Trails nearby</h3>
      <p className="text-soft mb-3 text-[13px]">Best known first</p>
      <div className="mb-2 grid grid-cols-[1fr_auto_auto] gap-2">
        <input
          aria-label="Filter by name"
          placeholder="Filter by name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={`${select} placeholder:text-soft min-w-0`}
        />
        <select
          aria-label="Difficulty"
          value={difficulty}
          onChange={(event) => setDifficulty(event.target.value as Difficulty | "")}
          className={select}
        >
          <option value="">Any level</option>
          <option value="easy">Easy</option>
          <option value="moderate">Moderate</option>
          <option value="hard">Hard</option>
          <option value="expert">Expert</option>
        </select>
        <select
          aria-label="Length"
          value={longest}
          onChange={(event) => setLongest(Number(event.target.value))}
          className={select}
        >
          <option value={0}>Any length</option>
          {[3, 6, 12, 20].map((km) => (
            <option key={km} value={km}>
              Under {f.length(km * 1000, units)}
            </option>
          ))}
        </select>
      </div>
      {isPending && <Busy>Loading trails from OpenStreetMap</Busy>}
      {area.error && <Problem error={area.error} retry={() => void area.refetch()} />}
      {area.data && !walks.isPending && shown.length === 0 && (
        <Note>No trail matches here. Clear the filters, or look around on the map.</Note>
      )}
      <ul className="divide-line divide-y">
        {shown.slice(0, 60).map(({ trail, length, sight, official }) => (
          <li key={trail.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openTrail(trail)}
              className="hover:bg-wash -ml-2 flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <strong className="block leading-snug">{trail.name}</strong>
                {closureOf(trail.name, alerts, "trail") && (
                  <span className="bg-stop mr-1.5 inline-block rounded-full px-2 text-[12px] font-semibold text-white">
                    Closed
                  </span>
                )}
                <span className="text-soft block text-[13px] first-letter:uppercase">
                  {[
                    isKnownHike(trail.id) && "popular, from the trailhead",
                    isWalk(trail.id) && "along mapped paths, there and back",
                    trail.isPart && "a stretch of this long trail",
                    trail.facts.difficulty,
                    official && "recommended by the park",
                    sight && `near ${sight.title.replace(/ \(.*/, "")}`,
                  ]
                    .filter(Boolean)
                    .join(", ") || "Difficulty not recorded"}
                </span>
              </span>
              <span className="tabular shrink-0 font-semibold">{f.length(length, units)}</span>
            </button>
            <button
              type="button"
              aria-pressed={compared.has(trail.id)}
              aria-label={`Compare ${trail.name}`}
              title="Compare"
              onClick={() => comparison.toggle(trail)}
              className="text-soft hover:bg-wash hover:text-ink aria-pressed:bg-accent aria-pressed:text-accentink grid size-10 shrink-0 place-items-center rounded-full"
            >
              <Scale className="size-[18px]" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
