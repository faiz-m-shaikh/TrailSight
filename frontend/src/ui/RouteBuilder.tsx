"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eraser,
  Footprints,
  Repeat,
  Share,
  Undo2,
  RefreshCw,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  boundsOf,
  formatCoordinates,
  lineLength,
  parseCoordinates,
  type Position,
} from "@/core/geo";
import { toGpx, withHeights } from "@/core/gpx";
import { measureClimb, profilePositions, toProfile, walkingHours } from "@/core/hike";
import { createTrail } from "@/core/trail";
import { joinLegs, type Leg } from "@/data/routing";
import { settlePoint } from "@/map/routePins";
import { fetchElevations } from "@/data/terrain";
import { useApp } from "@/state/app";
import { useRoute, type RoutePoint } from "@/state/route";
import { useSettings } from "@/state/settings";
import { downloadGpx } from "./download";
import * as f from "./format";
import { openTrail } from "./openTrail";
import { CheckFirst } from "./CheckFirst";
import { Button, IconButton, Note, Problem } from "./parts";
import { Profile } from "./Profile";
import { shareRoute } from "./share";
import { PlacePicker } from "./Search";
import { useRouteLegs } from "./useRouteLegs";

const PROBLEMS: Record<NonNullable<Leg["problem"]>, string> = {
  far: "Too far apart to follow trails. Add a point in between.",
  "off-trail": "No path is mapped here. The dotted line only shows the direction.",
  gap: "The paths do not connect. The dotted part has no mapped trail.",
};

/** Draw a route by hand: click the map, search or type coordinates, then drag to adjust. */
export function RouteBuilder() {
  const route = useRoute();
  const { points, title } = route;
  const units = useSettings((state) => state.units);
  const pace = useSettings((state) => state.pace);
  const moveCamera = useApp((state) => state.moveCamera);
  const legs = useRouteLegs();
  const isRouting = legs.some(({ isPending }) => isPending);
  const failed = legs.find(({ error }) => error);
  const line = useMemo(() => joinLegs(route.legs), [route.legs]);
  const isWhole = line.length > 1 && !isRouting && !failed;

  const profile = useQuery({
    queryKey: [
      "drawn-profile",
      line.length,
      line[0]?.join(),
      line.at(-1)?.join(),
      lineLength(line),
    ],
    queryFn: async () => {
      const places = profilePositions(line);
      const heights = await fetchElevations(places.map(({ position }) => position));
      return toProfile(places, heights);
    },
    enabled: isWhole,
    staleTime: Infinity,
    // The old profile stays up while a pin is being adjusted.
    placeholderData: (previous) => previous,
  });
  const isUpdating = isRouting || profile.isPlaceholderData;
  const climb = isWhole && profile.data ? measureClimb(profile.data) : null;
  const hours = isWhole && profile.data ? walkingHours(profile.data, pace).at(-1)! : null;
  const name = title.trim() || "My route";

  const gpx = () =>
    toGpx({
      name,
      description: "Drawn with TrailSight. Heights from Terrain Tiles.",
      segments: [withHeights(line, profile.data ?? [])],
      waypoints: points.map(({ name: own, position }, index) => ({
        name: own ?? usualName(index, points.length),
        symbol: "Flag, Blue",
        position,
      })),
    });
  const plan = () => {
    route.stop();
    const gaps = route.legs.flatMap(
      (leg) => leg?.parts.flatMap((part) => (part.onTrail ? [] : [part.line])) ?? [],
    );
    const id = `gpx-drawn-${line.length}-${Math.round(lineLength(line))}`;
    const named = points.flatMap(({ name: own, position }) =>
      own ? [{ name: own, position }] : [],
    );
    openTrail({ ...createTrail(id, name, [line], []), gaps, points: named });
  };
  return (
    <section aria-label="Draw a route" className="space-y-5 px-5 pt-1 pb-8">
      <header className="flex items-center gap-2">
        <input
          aria-label="Name of the route"
          placeholder="My route"
          value={title}
          onChange={(event) => route.setTitle(event.target.value)}
          className="placeholder:text-ink focus:border-accent min-w-0 flex-1 border-b-2 border-transparent bg-transparent text-[26px] font-semibold tracking-tight outline-none"
        />
        <button
          type="button"
          aria-label="Stop drawing"
          onClick={route.stop}
          className="bg-wash hover:bg-line grid size-10 shrink-0 place-items-center rounded-full"
        >
          <X className="size-5" />
        </button>
      </header>
      <PlacePicker
        label="Add a place or coordinates to the route"
        placeholder="Add a place or 46.02, 7.75"
        onChoose={(place) => {
          // Typed coordinates have no name of their own.
          const isNamed = place.kind !== "point";
          const at: Position = [place.longitude, place.latitude];
          const id = route.add(at, isNamed ? place.name : null);
          if (id) void settlePoint(id, at);
          moveCamera({
            fit: boundsOf([
              [...points.map(({ position }) => position), [place.longitude, place.latitude]],
            ]),
          });
        }}
      />
      {points.length === 0 ? (
        <Guide />
      ) : (
        <>
          <dl className="tabular grid grid-cols-4 gap-2" aria-busy={isUpdating}>
            {[
              ["Length", f.length(lineLength(line), units)],
              ["Up", f.height(climb?.gain, units)],
              ["Down", f.height(climb?.loss, units)],
              ["Time", hours === null ? "–" : f.duration(hours)],
            ].map(([label, value]) => (
              <div key={label} className={`transition-opacity ${isUpdating ? "opacity-40" : ""}`}>
                <dt className="text-soft text-[13px]">{label}</dt>
                <dd key={value} className="fade-in text-[17px] font-semibold">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {isWhole && profile.data && <Profile points={profile.data} />}
          {failed && <Problem error={failed.error!} retry={() => void failed.refetch()} />}
          <div className="flex gap-1.5">
            <Tool name="Undo" disabled={route.past.length === 0} onClick={route.undo}>
              <Undo2 />
            </Tool>
            <Tool name="Reverse" disabled={points.length < 2} onClick={route.reverse}>
              <Repeat />
            </Tool>
            <Tool name="Loop back" disabled={points.length < 2} onClick={route.closeLoop}>
              <RefreshCw />
            </Tool>
            <Tool name="Clear" onClick={route.clear}>
              <Eraser />
            </Tool>
          </div>
          <ol>
            {points.map((point, index) => (
              <PointRow
                key={point.id}
                point={point}
                index={index}
                count={points.length}
                leg={legs[index]?.data ?? null}
              />
            ))}
          </ol>
          <div className="flex gap-2">
            <Button
              primary
              disabled={!isWhole}
              onClick={() => downloadGpx(name, gpx())}
              className="flex-1"
            >
              <Download className="size-4" /> Save GPX
            </Button>
            <Button disabled={!isWhole} onClick={plan} className="flex-1">
              <Footprints className="size-4" /> Plan this hike
            </Button>
            <IconButton
              name="Share as a GPX file"
              disabled={!isWhole}
              onClick={() =>
                void shareRoute(name, gpx(), {
                  length: lineLength(line),
                  gain: climb?.gain ?? null,
                  hours,
                })
              }
            >
              <Share />
            </IconButton>
          </div>
          <Note>Tap the line to add a point in between.</Note>
          <CheckFirst about="route" />
        </>
      )}
    </section>
  );
}

/** What a point is called until someone names it. */
const usualName = (index: number, count: number) =>
  index === 0 ? "Start" : index === count - 1 ? "Finish" : `Point ${index + 1}`;

const Guide = () => (
  <ol className="stagger space-y-4 pt-1">
    {[
      ["Tap near any trail", "and your point jumps onto it. Searching works too."],
      ["Add the next point", "and the route follows the real paths in between."],
      ["Name your points", "such as Lunch spot or Last water. The names go into the GPX file."],
    ].map(([first, rest], index) => (
      <li key={first} className="flex gap-3.5 text-[15px]">
        <span className="bg-accent text-accentink grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold">
          {index + 1}
        </span>
        <span className="pt-0.5">
          <strong className="font-semibold">{first}</strong> {rest}
        </span>
      </li>
    ))}
  </ol>
);

function Tool({
  name,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { name: string }) {
  return (
    <button
      type="button"
      {...props}
      className="hover:bg-wash flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[12px] font-semibold disabled:opacity-35 [&_svg]:size-5"
    >
      {children}
      {name}
    </button>
  );
}

function PointRow({
  point,
  index,
  count,
  leg,
}: {
  point: RoutePoint;
  index: number;
  count: number;
  leg: Leg | null;
}) {
  const { move, remove, rename, swap } = useRoute();
  const units = useSettings((state) => state.units);
  const [longitude, latitude] = point.position;
  const place = formatCoordinates({ latitude, longitude });
  const [draft, setDraft] = useState<string | null>(null);
  const typed = draft === null ? null : parseCoordinates(draft);
  const finish = () => {
    if (typed) move(point.id, [typed.longitude, typed.latitude]);
    setDraft(null);
  };
  const [called, setCalled] = useState<string | null>(null);
  const isEnd = index === 0 || index === count - 1;
  const small = "text-soft hover:bg-wash hover:text-ink grid size-9 place-items-center rounded-full disabled:opacity-25"; // prettier-ignore
  const reason = leg?.problem && PROBLEMS[leg.problem];
  return (
    <li className="rise relative pb-4 last:pb-0">
      {index < count - 1 && (
        <span aria-hidden="true" className="bg-line absolute top-9 bottom-0 left-[13px] w-0.5" />
      )}
      <div className="flex items-center gap-3">
        <span
          className={`${isEnd ? "bg-accent text-accentink" : "bg-wash"} tabular z-10 grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-bold`}
        >
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <input
            aria-label={`Name of point ${index + 1}`}
            placeholder={`${usualName(index, count)}, tap to name`}
            maxLength={60}
            value={called ?? point.name ?? ""}
            onChange={(event) => setCalled(event.target.value)}
            onBlur={() => {
              if (called !== null && called.trim() !== (point.name ?? "")) rename(point.id, called);
              setCalled(null);
            }}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            className="placeholder:text-soft focus:border-accent w-full truncate border-b border-transparent bg-transparent text-[15px] font-semibold outline-none placeholder:font-normal max-md:text-[16px]"
          />
          <input
            aria-label={`Coordinates of point ${index + 1}`}
            aria-invalid={draft !== null && !typed}
            value={draft ?? place}
            onFocus={() => setDraft(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`)}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={finish}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            className={`tabular focus:border-accent aria-invalid:border-stop text-soft w-full truncate border-b border-transparent bg-transparent text-[13px] outline-none`}
          />
        </span>
        <button
          type="button"
          aria-label={`Move point ${index + 1} up`}
          disabled={index === 0}
          onClick={() => swap(index, index - 1)}
          className={small}
        >
          <ArrowUp className="size-4" />
        </button>
        <button
          type="button"
          aria-label={`Move point ${index + 1} down`}
          disabled={index === count - 1}
          onClick={() => swap(index, index + 1)}
          className={small}
        >
          <ArrowDown className="size-4" />
        </button>
        <button
          type="button"
          aria-label={`Remove point ${index + 1}`}
          onClick={() => remove(point.id)}
          className={small}
        >
          <X className="size-4" />
        </button>
      </div>
      {leg && (
        <p className="text-soft tabular mt-1 pl-10 text-[13px]">
          {f.length(lineLength(joinLegs([leg])), units)} to the next point
          {reason && <span className="text-caution block">{reason}</span>}
        </p>
      )}
    </li>
  );
}
