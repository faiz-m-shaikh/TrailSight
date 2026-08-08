"use client";

import { Check, Copy, Mail, MessageCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";

import type { Line } from "@/core/geo";
import { gpxFileName } from "@/core/gpx";
import { trailLink } from "@/core/share";
import type { Trail } from "@/core/trail";
import { useApp } from "@/state/app";
import { useSettings } from "@/state/settings";
import { downloadGpx } from "./download";
import * as f from "./format";

interface Message {
  title: string;
  text: string;
  url: string;
}

const useShareMenu = create<{ message: Message | null }>()(() => ({ message: null }));

/** Where the site runs right now, so shared links follow it to any domain. */
export const siteAddress = () => `${location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/`;

interface Facts {
  length: number;
  gain: number | null;
  hours: number | null;
}

function describe({ length, gain, hours }: Facts): string {
  const { units } = useSettings.getState();
  return [
    f.length(length, units),
    gain !== null && `${f.height(gain, units)} of climbing`,
    hours !== null && `about ${f.duration(hours)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Opens the share sheet of the phone or computer, or our own menu where there is none. */
export const shareTrail = (trail: Pick<Trail, "id" | "name">, route: Line, facts: Facts) =>
  share({
    title: `${trail.name} on TrailSight`,
    text: `Up for a hike? Have a look at ${trail.name}: ${describe(facts)}. Forecast, conditions and map are all here, for planning only:`,
    url: trailLink(siteAddress(), trail, route),
  });

/** Sends a drawn or imported route as a file, which every hiking app and watch can open. */
export async function shareRoute(name: string, gpx: string, facts: Facts): Promise<void> {
  const file = new File([gpx], gpxFileName(name), { type: "application/gpx+xml" });
  const message = {
    files: [file],
    title: name,
    text: `${name}: ${describe(facts)}. For planning only, not for navigation.`,
  };
  if (navigator.canShare?.(message)) {
    try {
      await navigator.share(message);
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  // Some browsers cannot send this kind of file, but everyone can attach a saved one.
  downloadGpx(name, gpx);
  useApp.getState().notify("Saved the GPX file. Attach it to a message");
}

async function share(message: Message): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share(message);
      return;
    } catch (error) {
      // Closing the sheet is a decision, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  useShareMenu.setState({ message });
}

/** For browsers without a share sheet of their own. */
export function ShareMenu() {
  const message = useShareMenu((state) => state.message);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (message) dialog.current?.showModal();
  }, [message]);
  if (!message) return null;
  const { title, text, url } = message;
  const whole = encodeURIComponent(`${text} ${url}`);
  const ways = [
    { name: "Messages", icon: MessageCircle, href: `sms:?&body=${whole}` },
    {
      name: "Email",
      icon: Mail,
      href: `mailto:?subject=${encodeURIComponent(title)}&body=${whole}`,
    },
  ];
  const close = () => {
    setCopied(false);
    useShareMenu.setState({ message: null });
  };
  return (
    <dialog
      ref={dialog}
      aria-label="Share"
      onClose={close}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
      className="bg-paper text-ink shadow-panel rise m-auto w-[min(400px,92vw)] rounded-[28px] p-5 backdrop:bg-[#0b121b]/55 backdrop:backdrop-blur-sm max-md:mb-4"
    >
      <div className="flex items-start gap-3">
        <h2 className="flex-1 text-[19px] leading-snug font-semibold">{title}</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
          className="bg-wash hover:bg-line grid size-10 shrink-0 place-items-center rounded-full"
        >
          <X className="size-5" />
        </button>
      </div>
      <p className="text-soft mt-1 text-[14px] leading-relaxed">{text}</p>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard.writeText(`${text} ${url}`).then(() => setCopied(true))
        }
        className="bg-wash hover:bg-line mt-4 flex min-h-13 w-full items-center gap-3 rounded-2xl px-4 text-left"
      >
        <span className="tabular min-w-0 flex-1 truncate text-[14px]">{url}</span>
        <span className="text-link flex items-center gap-1.5 text-[14px] font-semibold">
          {copied ? <Check className="pop size-4" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy"}
        </span>
      </button>
      <ul className="stagger mt-3 grid grid-cols-2 gap-2">
        {ways.map(({ name, icon: Icon, href }) => (
          <li key={name}>
            <a
              href={href}
              className="bg-wash hover:bg-accent hover:text-accentink flex flex-col items-center gap-2 rounded-2xl py-4 text-[13px] font-semibold transition-colors"
            >
              <Icon className="size-5" /> {name}
            </a>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
