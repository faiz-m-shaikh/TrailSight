"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Leaves a part of what was visible in view, so nobody loses their place. */
const STEP = 0.7;

/** A row that scrolls sideways, with an arrow at each end that has more to show. */
export function ScrollRow({ children }: { children: React.ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const measure = () => {
    const { scrollLeft, clientWidth, scrollWidth } = row.current!;
    const [before, after] = [scrollLeft > 4, scrollLeft + clientWidth < scrollWidth - 4];
    setMore((old) => (old.before === before && old.after === after ? old : { before, after }));
  };
  useEffect(() => {
    // Turning a phone, resizing the window or new buttons can all change what fits.
    const observer = new ResizeObserver(measure);
    observer.observe(row.current!);
    observer.observe(content.current!);
    return () => observer.disconnect();
  }, []);
  const move = (direction: 1 | -1) =>
    row.current!.scrollBy({ left: direction * row.current!.clientWidth * STEP });
  return (
    <div className="relative -mx-5">
      <div
        ref={row}
        onScroll={measure}
        className="[scrollbar-width:none] overflow-x-auto motion-safe:scroll-smooth"
      >
        <div ref={content} className="w-max px-5">
          {children}
        </div>
      </div>
      {more.before && <Arrow side="left" onClick={() => move(-1)} />}
      {more.after && <Arrow side="right" onClick={() => move(1)} />}
    </div>
  );
}

/** For the mouse and fingers. With a keyboard, the row follows the button in focus. */
function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <div
      aria-hidden="true"
      className={`from-paper via-paper pointer-events-none absolute inset-y-0 flex w-20 items-center via-45% to-transparent px-3 ${side === "left" ? "left-0 bg-linear-to-r" : "right-0 justify-end bg-linear-to-l"}`}
    >
      <button
        type="button"
        tabIndex={-1}
        onClick={onClick}
        className="border-line bg-paper hover:bg-wash pointer-events-auto grid size-9 place-items-center rounded-full border"
      >
        <Icon className="size-5" />
      </button>
    </div>
  );
}
