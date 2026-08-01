"use client";

import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";

import { useApp, type SheetStop } from "@/state/app";

/** Share of the screen each stop covers on a phone. The lowest one only keeps search in reach. */
const STOPS: Record<SheetStop, number> = { low: 0, half: 0.52, full: 0.93 };
const ORDER: SheetStop[] = ["low", "half", "full"];
const LOW_HEIGHT = 136;
/** Taps on these must reach them, so they never start a drag. */
const NOT_A_HANDLE = 'input, button:not([data-grip]), summary, a, [role="listbox"]';
/** Less movement than this is a tap on the handle. */
const TAP_PX = 6;
/** Pixels per millisecond that count as a flick. */
const FLICK_SPEED = 0.45;

export const sheetHeight = (stop: SheetStop, screen: number) =>
  Math.max(STOPS[stop] * screen, LOW_HEIGHT);

/** A card beside the map on wide screens, and a panel to drag up over it on phones. */
export function Sheet({
  header,
  isHidden,
  children,
}: {
  header: ReactNode;
  /** Out of the way, but still there with everything in it. */
  isHidden: boolean;
  children: ReactNode;
}) {
  const sheet = useApp((state) => state.sheet);
  const setSheet = useApp((state) => state.setSheet);
  const drag = useRef<{
    y: number;
    height: number;
    at: number;
    speed: number;
    onGrip: boolean;
  } | null>(null);
  const toggle = () => setSheet(sheet === "low" ? "half" : "low");

  useEffect(() => {
    const place = () => setHeight(sheetHeight(sheet, innerHeight));
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [sheet]);

  const start = (event: PointerEvent<HTMLElement>) => {
    if (matchMedia("(width >= 48rem)").matches) return;
    if ((event.target as Element).closest(NOT_A_HANDLE)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      y: event.clientY,
      height: sheetHeight(sheet, innerHeight),
      at: event.timeStamp,
      speed: 0,
      onGrip: (event.target as Element).closest("[data-grip]") !== null,
    };
    document.documentElement.classList.add("is-dragging");
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    const change = from.y - event.clientY;
    from.speed = change / Math.max(event.timeStamp - from.at, 1);
    setHeight(Math.min(Math.max(from.height + change, LOW_HEIGHT), innerHeight * STOPS.full));
  };
  const release = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    drag.current = null;
    document.documentElement.classList.remove("is-dragging");
    // The header has captured the pointer, so the handle never sees a click of its own.
    if (from.onGrip && Math.abs(from.y - event.clientY) < TAP_PX) return toggle();
    const height = from.height + from.y - event.clientY;
    const nearest = ORDER.reduce((a, b) =>
      Math.abs(sheetHeight(b, innerHeight) - height) <
      Math.abs(sheetHeight(a, innerHeight) - height)
        ? b
        : a,
    );
    const isFlick = Math.abs(from.speed) > FLICK_SPEED && nearest === sheet;
    const flicked = ORDER[ORDER.indexOf(sheet) + Math.sign(from.speed)];
    const next = isFlick && flicked ? flicked : nearest;
    if (next === sheet) setHeight(sheetHeight(sheet, innerHeight));
    else setSheet(next);
  };
  return (
    // Clipped rather than hidden, because a hidden box can still be scrolled out of place by
    // whatever scrolls something inside it into view.
    <aside
      aria-label="Details"
      inert={isHidden}
      className={`sheet bg-paper shadow-panel absolute z-20 flex flex-col overflow-clip max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-[28px] md:top-3 md:bottom-3 md:left-3 md:w-[420px] md:rounded-[28px] ${isHidden ? "is-away" : ""}`}
    >
      <header
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
        className="relative z-10 shrink-0 px-4 pt-1 md:px-5 md:pt-4"
      >
        <button
          type="button"
          data-grip
          aria-label={sheet === "low" ? "Open the panel" : "Lower the panel"}
          onClick={(event) => event.detail === 0 && toggle()}
          className="mx-auto mb-1 grid h-5 w-24 place-items-center md:hidden"
        >
          <span className="bg-line h-1 w-10 rounded-full" />
        </button>
        {header}
      </header>
      {children}
    </aside>
  );
}

const setHeight = (pixels: number) =>
  document.documentElement.style.setProperty("--sheet", `${Math.round(pixels)}px`);
