"use client";

import { CloudDownload, Send } from "lucide-react";
import { useEffect, useState } from "react";

import type { Plan } from "@/core/plan";
import { trailLink } from "@/core/share";
import { isOwnRoute } from "@/core/trail";
import { HOUR_MS } from "@/core/weather";
import { isOffline, removeOffline, saveOffline } from "@/data/offline";
import * as f from "./format";
import { Button, Note, Section } from "./parts";
import { siteAddress } from "./share";
import type { useHike } from "./useHike";

/** How long after the planned return someone at home should start to worry. */
const OVERDUE_HOURS = 3;

/** Getting ready for the day itself: save for no signal, and tell someone. */
export function TakeItWithYou({
  hike,
  plan,
}: {
  hike: ReturnType<typeof useHike>;
  plan: Plan | null;
}) {
  const { trail, forecast, at } = hike;
  const [saved, setSaved] = useState<"no" | "yes" | number>("no");
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    void isOffline(trail.id).then((known) => known && setSaved("yes"));
  }, [trail.id]);

  const save = async () => {
    setMessage(null);
    setSaved(0);
    try {
      await saveOffline(trail, (share) => setSaved(share));
      setSaved("yes");
    } catch (error) {
      setSaved("no");
      setMessage(error instanceof Error ? error.message : "The map could not be saved.");
    }
  };
  const tell = async () => {
    if (!plan || !forecast) return;
    const zone = forecast.timezone;
    const place = `${at.latitude.toFixed(5)}, ${at.longitude.toFixed(5)}`;
    const text = [
      `I am hiking ${trail.name}.`,
      `Start: ${f.dayTime(plan.start, zone)}, at ${place}`,
      `Back around: ${f.clock(plan.finish, zone)}`,
      `Please check on me if you have not heard anything by ${f.clock(plan.finish + OVERDUE_HOURS * HOUR_MS, zone)}.`,
      // A route of one's own has no page to link to.
      ...(isOwnRoute(trail) ? [] : [trailLink(siteAddress(), trail, hike.route)]),
    ].join("\n");
    try {
      if (navigator.share) await navigator.share({ title: `Hiking ${trail.name}`, text });
      else {
        await navigator.clipboard.writeText(text);
        setMessage("Copied. Paste it into a message to someone you trust.");
      }
    } catch {
      // Closing the share sheet is not a problem.
    }
  };
  const isSaving = typeof saved === "number";
  return (
    <Section title="Take it with you">
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={isSaving}
          onClick={() =>
            saved === "yes" ? void removeOffline(trail.id).then(() => setSaved("no")) : void save()
          }
        >
          <CloudDownload className="size-4" />
          {isSaving
            ? `Saving ${Math.round(saved * 100)}%`
            : saved === "yes"
              ? "Saved, remove"
              : "Save for offline"}
        </Button>
        <Button disabled={!plan} onClick={() => void tell()}>
          <Send className="size-4" /> Send my plan
        </Button>
      </div>
      <div className="mt-3">
        <Note>
          {message ??
            "Most trails have no signal, so save the map before you go, and carry a paper one too."}
        </Note>
      </div>
    </Section>
  );
}
