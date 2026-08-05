"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Search as SearchIcon, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { formatCoordinates, parseCoordinates, type Coordinates } from "@/core/geo";
import { loadIndex, searchLocal, searchPlaces, withoutRepeats, type Match } from "@/data/search";
import { hikesAsPlaces } from "@/data/hikes";
import { fetchRowPhoto, type Photo } from "@/data/wiki";
import { useApp } from "@/state/app";
import { openMatch } from "./openTrail";
import { Credit } from "./Photos";

const NEAR_FROM_ZOOM = 7;
const MOST_POPULAR = 7;
const COORDINATES = "Coordinates";

/** Finds a place and opens it. */
export function Search() {
  const setSearching = useApp((state) => state.setSearching);
  return (
    <PlacePicker
      label="Search for a trail, park, mountain or town"
      placeholder="Find a hike or place"
      suggestsHikes
      // On a phone the keyboard covers half the screen, so the results need the other half.
      onFocus={() => useApp.getState().setSheet("full")}
      onOpenChange={setSearching}
      onChoose={(match) => {
        useApp.getState().setSheet("half");
        openMatch(match);
      }}
    />
  );
}

/** A search box that also understands typed coordinates. */
export function PlacePicker({
  label,
  placeholder,
  suggestsHikes = false,
  onChoose,
  onFocus,
  onOpenChange,
}: {
  label: string;
  placeholder: string;
  /** Offers popular hikes before anything is typed. */
  suggestsHikes?: boolean;
  onFocus?: () => void;
  /** Called when results appear and when they go away. */
  onOpenChange?: (isOpen: boolean) => void;
  onChoose: (match: Match) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const quick = useDebounced(text.trim(), 60);
  const settled = useDebounced(text.trim(), 450);
  const listId = useId();
  const typed = parseCoordinates(text);
  // Only a region that is really being looked at says something about what is meant.
  const near = useApp(
    useShallow(({ camera: { zoom, latitude, longitude } }) =>
      zoom > NEAR_FROM_ZOOM
        ? { latitude: Math.round(latitude), longitude: Math.round(longitude) }
        : null,
    ),
  );
  const area = near && `${near.latitude},${near.longitude}`;

  // Our own index answers while typing. Outside services are asked once typing stops.
  const local = useQuery({
    queryKey: ["search-local", quick, area],
    queryFn: () => searchLocal(quick, near),
    enabled: quick.length > 1 && !typed,
    staleTime: Infinity,
  });
  const full = useQuery({
    queryKey: ["search", settled, area],
    queryFn: ({ signal }) => searchPlaces(settled, signal, near),
    enabled: settled.length > 2 && !typed,
    staleTime: Infinity,
  });
  const typing = text.trim().length > 1;
  // Before anything is typed, the hikes most people look for.
  const popular = useQuery({
    queryKey: ["popular"],
    queryFn: async () => withoutRepeats(await hikesAsPlaces()),
    enabled: suggestsHikes && open && !text,
    staleTime: Infinity,
  });
  const results = typed
    ? [atCoordinates(typed)]
    : !text
      ? (popular.data?.slice(0, MOST_POPULAR) ?? [])
      : (settled === text.trim() && full.data) || local.data?.slice(0, 7) || [];
  const searching = typing && !typed && (settled !== text.trim() || full.isFetching);

  const pictures = useRowPictures(results, open && settled === text.trim());

  const isShown = open && (typing || (!text && results.length > 0));
  useEffect(() => onOpenChange?.(isShown), [isShown, onOpenChange]);

  const choose = (match: Match) => {
    onChoose(match);
    setText("");
    setOpen(false);
  };
  return (
    <div
      className="relative"
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
    >
      <SearchIcon className="text-soft pointer-events-none absolute top-3.5 left-4 z-10 size-5" />
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open && (typing || !text)}
        aria-controls={listId}
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onFocus={() => {
          setOpen(true);
          onFocus?.();
          void loadIndex().catch(() => {});
        }}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Enter" && results[active]) choose(results[active]);
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step && results.length) {
            event.preventDefault();
            setActive((active + step + results.length) % results.length);
          }
        }}
        className="bg-wash placeholder:text-soft focus:border-accent focus:bg-paper h-12 w-full rounded-full border-2 border-transparent pr-10 pl-12 text-[16px] transition-[border-color,background-color] duration-300 outline-none"
      />
      {text && (
        <button
          type="button"
          aria-label="Clear"
          onClick={() => setText("")}
          className="text-soft absolute top-3 right-3 p-1"
        >
          <X className="size-4" />
        </button>
      )}
      {isShown && (
        <div
          className={`${suggestsHikes ? "results" : ""} rise -mx-3 mt-2 max-h-[calc(100dvh-210px)] overflow-y-auto overscroll-contain md:max-h-[calc(100dvh-150px)]`}
        >
          {!text && <p className="text-soft px-4 pt-1 pb-1.5 text-[13px]">Popular hikes</p>}
          <ul id={listId} role="listbox" aria-label="Results">
            {results.map((match, index) => (
              <li
                key={`${match.name}${match.latitude}${match.longitude}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={(event) => (event.target as Element).closest("a") ?? choose(match)}
                className="aria-selected:bg-wash flex cursor-pointer items-center gap-3 px-3 py-2"
              >
                <Thumb match={match} picture={pictures[index]} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{match.name}</span>
                  <span className="text-soft line-clamp-1 text-[13px] first-letter:uppercase">
                    {match.note || [match.kind, match.region].filter(Boolean).join(", ")}
                  </span>
                  {pictures[index] && pictures[index] !== "loading" && (
                    <Credit photo={pictures[index]} isShort className="text-soft/80 truncate" />
                  )}
                </span>
              </li>
            ))}
          </ul>
          {(searching || (typing && results.length === 0)) && (
            <p role="status" className="text-soft px-4 py-2 text-[13px]">
              {searching
                ? "Searching more places"
                : (full.error?.message ?? "Nothing found. Try adding the state or country.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const atCoordinates = (at: Coordinates): Match => ({
  ...at,
  name: formatCoordinates(at),
  region: "",
  note: COORDINATES,
  kind: "point",
  aliases: "",
  fame: 0,
  score: 0,
  picture: null,
  image: null,
});

type RowPicture = Photo | "loading" | null;

/** Pictures for what was found, once typing has stopped. Hikes of our own bring theirs along. */
function useRowPictures(matches: Match[], isWanted: boolean): RowPicture[] {
  const found = useQueries({
    queries: matches.map(({ name, image, picture, latitude, longitude, note }) => ({
      queryKey: ["row-photo", name, latitude.toFixed(2), longitude.toFixed(2)],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchRowPhoto({ name, image, latitude, longitude }, signal),
      enabled: isWanted && !picture && note !== COORDINATES,
      staleTime: Infinity,
    })),
  });
  return matches.map(
    ({ picture }, index) =>
      picture ?? found[index].data ?? (found[index].isFetching ? "loading" : null),
  );
}

const Thumb = ({ match, picture }: { match: Match; picture: RowPicture }) => (
  <span
    className={`${picture === "loading" ? "shimmer" : "bg-wash"} grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl`}
  >
    {picture === "loading" ? null : picture ? (
      // eslint-disable-next-line @next/next/no-img-element -- remote and already sized
      <img src={picture.thumbnail} alt="" className="fade-in size-full object-cover" />
    ) : (
      <svg viewBox="0 0 24 24" className="text-soft size-5" aria-hidden="true">
        <path
          d={
            match.kind === "trail"
              ? "M7 21c0-5 10-5 10-10S9 8 9 3"
              : match.kind === "town"
                ? "M4 21V9l6-4v16M10 21h10V11H10"
                : "M3 20 9 8l4 7 2.500-4L21 20Z"
          }
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    )}
  </span>
);

function useDebounced(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
