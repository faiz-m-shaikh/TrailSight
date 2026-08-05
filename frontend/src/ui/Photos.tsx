"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import type { Coordinates } from "@/core/geo";
import { seenFromAbove } from "@/data/imagery";
import type { Photo } from "@/data/wiki";
import { usePhotos } from "./useHike";

/** Who took a picture and under which licence, always beside or on the picture itself. */
export const Credit = ({
  photo,
  isShort = false,
  className = "",
}: {
  photo: Photo;
  /** Without its title, where there is only room for one line. The link leads to it. */
  isShort?: boolean;
  className?: string;
}) => (
  <p className={`text-[11px] leading-snug ${className}`}>
    {photo.isNearby && "Nearby. "}
    {photo.isAbove
      ? isShort
        ? "From above, "
        : "Seen from above. Image "
      : !isShort && <>“{photo.title}” by </>}
    <a
      href={photo.page}
      title={photo.title}
      target="_blank"
      rel="noreferrer"
      className="hover:underline"
    >
      {isShort && !photo.isAbove && "Photo "}
      {photo.author}
    </a>
    ,{" "}
    {photo.licenceUrl ? (
      <a href={photo.licenceUrl} target="_blank" rel="noreferrer" className="hover:underline">
        {photo.licence}
      </a>
    ) : (
      photo.licence
    )}
    {!isShort && !photo.isAbove && ", via Wikimedia Commons"}
  </p>
);

const CAPTION =
  "absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/80 to-transparent px-5 pt-8 pb-2.5 text-white";

/** Large pictures at the top of a place or trail. */
export function PhotoHero({
  name,
  at,
  first,
}: {
  name: string | null;
  at: Coordinates;
  /** A picture that surely shows it, before those that were found. */
  first?: Photo;
}) {
  const { data, isPending } = usePhotos(name, at);
  const [index, setIndex] = useState(0);
  // Pictures that would not load are passed over instead of leaving a black field.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const found = (data ?? []).filter(({ page }) => page !== first?.page);
  const photos = [...(first ? [first] : []), ...found].filter(({ page }) => !broken.has(page));
  if (isPending && !first) return <div className="shimmer h-56 max-md:h-40" />;
  const above: Photo = { ...seenFromAbove(at), isAbove: true };
  if (photos.length === 0 && !broken.has(above.page)) photos.push(above);
  // The back button lies on the picture and keeps its room without one.
  if (photos.length === 0) return <div className="h-13" />;
  const photo = photos[index % photos.length];
  const turn = (step: number) => setIndex((index + step + photos.length) % photos.length);
  const arrow = "absolute top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white hover:bg-black/70"; // prettier-ignore
  return (
    <figure className="shimmer relative h-56 overflow-hidden max-md:h-40">
      {/* eslint-disable-next-line @next/next/no-img-element -- remote and already sized */}
      <img
        key={photo.page}
        src={photo.thumbnail}
        alt={photo.title}
        onError={() => setBroken((known) => new Set(known).add(photo.page))}
        className="fade-in size-full object-cover"
      />
      <figcaption className={CAPTION}>
        <Credit photo={photo} className="line-clamp-2" />
        {photos.length > 1 && (
          <span className="tabular shrink-0 text-[11px]">
            {(index % photos.length) + 1} / {photos.length}
          </span>
        )}
      </figcaption>
      {photos.length > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous photo"
            className={`${arrow} left-3`}
            onClick={() => turn(-1)}
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Next photo"
            className={`${arrow} right-3`}
            onClick={() => turn(1)}
          >
            <ChevronRight className="size-5" />
          </button>
        </>
      )}
    </figure>
  );
}
