import { ChevronDown, ChevronRight } from "lucide-react";

import { Note, Section } from "./parts";
import type { Finding, Tone, useFindings } from "./useFindings";

export const TONES: Record<Tone, string> = {
  stop: "bg-stop",
  care: "bg-caution",
  none: "bg-soft",
  good: "bg-good",
};

/** What official services report about a place, the most serious first. */
export function Conditions({
  findings,
  missing,
  isLoading,
  uncovered,
}: ReturnType<typeof useFindings>) {
  return (
    <Section title="Current conditions" id="conditions">
      <ul className="divide-line -mt-1 divide-y">
        {findings.map((finding) => (
          <Row key={finding.id} finding={finding} />
        ))}
      </ul>
      {isLoading && (
        <p role="status" className="text-soft mt-3 text-[14px]">
          Asking the official services
          <span className="shimmer mt-2 block h-4 rounded-full" />
        </p>
      )}
      {missing.length > 0 && (
        <p role="alert" className="border-caution mt-3 border-l-4 pl-3 text-[14px]">
          Did not answer, so nothing is known about: {missing.join(", ").toLowerCase()}.
        </p>
      )}
      {uncovered.length > 0 && (
        <p className="bg-wash mt-3 rounded-2xl px-4 py-3 text-[14px] leading-snug">
          <strong>Not reported for this country:</strong> {uncovered.join(", ")}. Ask locally.
        </p>
      )}
      <div className="mt-3">
        <Note>Reports are from today, whichever day you plan for. Look again before you go.</Note>
      </div>
    </Section>
  );
}

function Row({ finding }: { finding: Finding }) {
  const { tone, title, text, more, source } = finding;
  const head = (
    <>
      <span className={`${TONES[tone]} mt-[7px] size-2.5 shrink-0 rounded-full`} />
      <span className="min-w-0 flex-1">
        <strong className="block leading-snug font-semibold">{title}</strong>
        <span className="block text-[14px] leading-snug">{text}</span>
      </span>
    </>
  );
  return (
    <li className="rise py-3 text-[15px]">
      {more ? (
        <details className="group">
          <summary className="flex list-none gap-3 [&::-webkit-details-marker]:hidden">
            {head}
            <ChevronDown className="text-soft mt-1 size-4 shrink-0 transition-transform duration-300 group-open:rotate-180" />
          </summary>
          <p className="py-2 pl-5.5 text-[14px] leading-relaxed whitespace-pre-line">{more}</p>
        </details>
      ) : (
        <div className="flex gap-3">{head}</div>
      )}
      <p className="text-soft pl-5.5 text-[12px]">{source}</p>
    </li>
  );
}

const MOST_URGENT = 5;

/** The few things that can rule a hike out, shown before anything else. */
export function Urgent({
  findings,
  missing,
  onOpen,
}: {
  findings: Finding[];
  missing: string[];
  onOpen: () => void;
}) {
  const urgent = findings.filter(({ tone }) => tone === "stop");
  if (urgent.length === 0 && missing.length === 0) return null;
  const rest = urgent.length - MOST_URGENT;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="rise mt-4 flex w-full items-center gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--color-stop)_11%,transparent)] px-4 py-3 text-left"
    >
      <span className="min-w-0 flex-1">
        {urgent.slice(0, MOST_URGENT).map(({ id, title }) => (
          <strong key={id} className="block text-[15px] leading-snug font-semibold">
            {title}
          </strong>
        ))}
        <span className="mt-0.5 block text-[13px]">
          {urgent.length === 0
            ? `Could not check: ${missing.join(", ").toLowerCase()}`
            : `${rest > 0 ? `${rest} more. ` : ""}See all conditions`}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0" />
    </button>
  );
}
