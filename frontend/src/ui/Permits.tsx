import { Ticket } from "lucide-react";

import { entryOf, isRequired } from "@/core/permits";
import type { Park } from "@/core/parks";
import type { Permit } from "@/core/trail";
import { Note, Section } from "./parts";

/** What to book and pay before setting off, in the words of whoever manages the trail. */
export function Permits({
  permits,
  park,
  isTrail = false,
}: {
  permits: Permit[];
  park: Park | null;
  isTrail?: boolean;
}) {
  const entry = park && entryOf(park);
  if (permits.length === 0 && !park) return null;
  return (
    <Section title="Permits and entry">
      {permits.map((permit) => (
        <div
          key={permit.title}
          className={`mb-2 rounded-2xl px-4 py-3 ${isRequired(permit) ? "bg-[color-mix(in_srgb,var(--color-caution)_16%,transparent)]" : "bg-wash"}`}
        >
          <h4 className="flex gap-2.5 text-[15px] leading-snug font-semibold">
            <Ticket className="mt-0.5 size-4 shrink-0" /> {permit.title}
          </h4>
          <p className="mt-1 text-[14px] leading-relaxed">{permit.text}</p>
          <p className="text-soft mt-1 text-[12px]">{permit.from}</p>
        </div>
      ))}
      {park && (
        <p className="mt-1 text-[15px]">
          {entry ? (
            <>
              Entry to {park.name} costs{" "}
              <strong>
                ${Math.round(entry.cost)} a {entry.per}
              </strong>
              {entry.takesNationalPass &&
                ", or nothing with the annual pass for all national parks"}
              .
            </>
          ) : (
            `${park.name} lists no entrance fee.`
          )}
          {permits.length === 0 && isTrail && " The park names no permit for this trail."}
        </p>
      )}
      <div className="mt-2">
        <Note>Rules change from season to season. Check them again when you book.</Note>
      </div>
    </Section>
  );
}
