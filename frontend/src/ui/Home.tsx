"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Route } from "lucide-react";
import { useState } from "react";

import { boundsOf, mercatorY, type Line } from "@/core/geo";
import { parseGpx } from "@/core/gpx";
import { createTrail } from "@/core/trail";
import { describeSky } from "@/core/weather";
import { loadHikes, type KnownHike } from "@/data/hikes";
import { fetchToday } from "@/data/openMeteo";
import { useRoute } from "@/state/route";
import { useSettings, type Recent } from "@/state/settings";
import { CheckFirst } from "./CheckFirst";
import * as f from "./format";
import { openKnownHike, openTrail, reopen } from "./openTrail";
import { Busy, Button, Problem, SkyIcon } from "./parts";
import { Credit } from "./Photos";
import { ScrollRow } from "./ScrollRow";
import { TermsLink } from "./TermsLink";

const [FIRST_SHOWN, MORE] = [6, 12];
const TODAY_AGAIN_MS = 30 * 60_000;
const ANYWHERE = "All";
const MILE_M = 1609.344;

export function Home() {
  return (
    <div className="stagger space-y-8 px-5 pt-1 pb-8">
      <header>
        <h2 className="text-[28px] leading-[1.1] font-semibold tracking-tight text-balance">
          Know before you go
        </h2>
        <p className="text-soft mt-2 text-[15px] leading-relaxed">
          Summit to base forecasts for any trail in the world, with the warnings and conditions that
          official services report for it.
        </p>
      </header>
      <YourPlaces />
      <Popular />
      <OwnRoute />
      <footer>
        <CheckFirst about="site" />
        <TermsLink className="text-soft mt-1 inline-block py-1 text-[13px] underline" />
      </footer>
    </div>
  );
}

/** Hikes and places as a row of buttons, for the saved and the latest ones. */
function Shortcuts({
  title,
  places,
  children,
}: {
  title: string;
  places: Recent[];
  children?: React.ReactNode;
}) {
  const client = useQueryClient();
  if (places.length === 0) return null;
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-[18px] font-semibold tracking-tight">{title}</h3>
        {children}
      </div>
      <ScrollRow>
        <ul className="flex gap-2">
          {places.map((seen) => (
            <li key={`${seen.trailId}${seen.name}`} className="shrink-0">
              <button
                type="button"
                onClick={() => void reopen(client, seen)}
                className="bg-wash hover:bg-line min-h-10 rounded-full px-4 text-[14px] font-semibold"
              >
                {seen.name}
              </button>
            </li>
          ))}
        </ul>
      </ScrollRow>
    </section>
  );
}

function YourPlaces() {
  const { saved, recent, forget } = useSettings();
  return (
    <>
      <Shortcuts title="Saved" places={saved} />
      <Shortcuts title="Recently viewed" places={recent}>
        <button type="button" onClick={forget} className="text-soft text-[14px] underline">
          Clear
        </button>
      </Shortcuts>
    </>
  );
}

function Popular() {
  const { data, error, refetch } = useQuery({
    queryKey: ["hikes"],
    queryFn: loadHikes,
    staleTime: Infinity,
  });
  const [region, setRegion] = useState(ANYWHERE);
  const [count, setCount] = useState(FIRST_SHOWN);
  const regions = [ANYWHERE, ...new Set(data?.map(({ known }) => known.region))];
  const hikes = data?.filter(({ known }) => region === ANYWHERE || known.region === region) ?? [];
  const shown = hikes.slice(0, count);
  const today = useQuery({
    queryKey: ["today", shown.map(({ id }) => id).join()],
    queryFn: ({ signal }) =>
      fetchToday(shown.map(({ lines: [[[longitude, latitude]]] }) => ({ latitude, longitude })), signal),
    enabled: shown.length > 0,
    staleTime: TODAY_AGAIN_MS,
    refetchInterval: TODAY_AGAIN_MS,
  }); // prettier-ignore
  return (
    <section aria-label="Popular hikes">
      <h3 className="mb-3 text-[18px] font-semibold tracking-tight">Popular hikes</h3>
      <ScrollRow>
        <div role="group" aria-label="Part of the world" className="flex gap-1.5">
          {regions.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={region === name}
              onClick={() => {
                setRegion(name);
                setCount(FIRST_SHOWN);
              }}
              className="bg-wash hover:bg-line aria-pressed:bg-ink aria-pressed:text-paper min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold"
            >
              {name}
            </button>
          ))}
        </div>
      </ScrollRow>
      {error && <Problem error={error} retry={() => void refetch()} />}
      {!data && !error && <Busy>Loading</Busy>}
      <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5">
        {shown.map((hike, index) => (
          <Card key={hike.id} hike={hike} today={today.data?.[index]} />
        ))}
      </ul>
      {hikes.length > count && (
        <Button onClick={() => setCount(count + MORE)} className="mt-5 w-full">
          Show more
        </Button>
      )}
    </section>
  );
}

function Card({
  hike,
  today,
}: {
  hike: KnownHike;
  today?: { code: number | null; high: number | null };
}) {
  const sky = describeSky(today?.code ?? null);
  const units = useSettings((state) => state.units);
  const { area, picture, length, miles, gain, hours } = hike.known;
  const facts = [
    f.length(miles ? miles * MILE_M : length, units),
    `${f.height(gain, units)} up`,
    `${Math.round(hours)} h`,
  ];
  return (
    <li>
      <button
        type="button"
        onClick={() => void openKnownHike(hike.id)}
        className="group block w-full text-left"
      >
        <span className="bg-wash relative block aspect-[4/3] overflow-hidden rounded-2xl">
          {!picture ? (
            <RouteDrawing line={hike.lines[0]} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- remote and already sized
            <img
              src={picture.thumbnail}
              alt=""
              loading="lazy"
              className="fade-in size-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          )}
          {today && today.high !== null && (
            <span
              title={`Today at the start: ${sky.label.toLowerCase()}`}
              className="bg-paper shadow-float fade-in tabular absolute top-2 right-2 flex items-center gap-1 rounded-full py-0.5 pr-2.5 pl-1.5 text-[13px] font-semibold"
            >
              <SkyIcon sky={sky.sky} className="size-5" />
              <span className="sr-only">Today {sky.label}, </span>
              {f.temperature(today.high, units)}
            </span>
          )}
        </span>
        <strong className="mt-2 block text-[15px] leading-tight">{hike.name}</strong>
        <span className="text-soft block text-[13px]">{area}</span>
        <span className="tabular mt-0.5 block text-[13px] font-semibold">{facts.join(" · ")}</span>
      </button>
      {picture && <Credit photo={picture} isShort className="text-soft/80 truncate" />}
    </li>
  );
}

const [WIDE, HIGH, EDGE] = [160, 120, 22];

/** The hike's own line, for the few without a picture that surely shows it. */
function RouteDrawing({ line }: { line: Line }) {
  const { west, east, south, north } = boundsOf([line]);
  const [left, right, top, bottom] = [west, east, -mercatorY(north), -mercatorY(south)];
  const across = ((right - left) * Math.PI) / 180;
  const scale = Math.min((WIDE - 2 * EDGE) / across, (HIGH - 2 * EDGE) / (bottom - top));
  const points = line.map(([x, y]) => {
    const [fromLeft, fromTop] = [((x - left) * Math.PI) / 180, -mercatorY(y) - top];
    return [
      WIDE / 2 + (fromLeft - across / 2) * scale,
      HIGH / 2 + (fromTop - (bottom - top) / 2) * scale,
    ].map((value) => value.toFixed(1));
  });
  return (
    <svg viewBox={`0 0 ${WIDE} ${HIGH}`} className="text-link size-full" aria-hidden="true">
      <path
        d={`M${points.join("L")}`}
        pathLength="1"
        className="draw"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={points[0][0]} cy={points[0][1]} r="4" fill="currentColor" />
    </svg>
  );
}

function OwnRoute() {
  const startRoute = useRoute((state) => state.start);
  const [problem, setProblem] = useState<string | null>(null);
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { name, lines, points } = parseGpx(await file.text());
      openTrail({ ...createTrail(`gpx-${file.name}-${file.size}`, name, lines, []), points });
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That file could not be read.");
    }
  };
  return (
    <section aria-label="Your own route">
      <h3 className="mb-3 text-[18px] font-semibold tracking-tight">Your own route</h3>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={startRoute}>
          <Route className="size-4" /> Create
        </Button>
        <label className="bg-wash hover:bg-line inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold">
          <FolderOpen className="size-4" /> Open a GPX
          <input
            type="file"
            accept=".gpx"
            className="sr-only"
            onChange={(event) => void importFile(event.target.files?.[0])}
          />
        </label>
      </div>
      {problem && (
        <p role="alert" className="text-stop mt-2 text-[15px]">
          {problem}
        </p>
      )}
    </section>
  );
}
