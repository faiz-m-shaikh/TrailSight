"use client";

import { useEffect, useRef, useState } from "react";

import { SUMMARY, WELCOME } from "@/core/terms";
import { siteUrl } from "@/data/site";
import { useAgreement } from "@/state/agreement";
import { Mark } from "./Mark";
import { Button } from "./parts";
import { TermsLink } from "./TermsLink";
import type { Theme } from "./useTheme";

/**
 * Takes the place of the site until someone agrees. The box to tick comes after the text, so that on
 * a small screen nobody reaches it without passing the risks.
 */
export function Agreement({ theme }: { theme: Theme }) {
  const agree = useAgreement((state) => state.agree);
  const [isChecked, setChecked] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="fixed inset-0 grid place-items-center overflow-hidden bg-[#0b121b] p-3">
      {/* Only a picture of the map. The real one is not loaded yet. */}
      <div
        aria-hidden="true"
        className="absolute -inset-10 bg-cover bg-center opacity-60 blur-xl"
        style={{
          backgroundImage: `url(${siteUrl(`look/map${theme === "dark" ? "-dark" : ""}.webp`)})`,
        }}
      />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agreement-title"
        aria-describedby="agreement-summary"
        tabIndex={-1}
        className="bg-paper shadow-panel rise relative max-h-[calc(100dvh-24px)] w-full max-w-[540px] overflow-y-auto overscroll-contain rounded-[28px] outline-none"
      >
        <div id="agreement-summary" className="px-6 pt-6 pb-5 sm:px-8 sm:pt-8">
          <Mark className="size-10" />
          <h2
            id="agreement-title"
            className="mt-4 text-[26px] leading-[1.15] font-semibold tracking-tight text-balance"
          >
            Welcome to TrailSight
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed">{WELCOME}</p>
          <h3 className="mt-6 text-[17px] font-semibold">Good to know</h3>
          <ul className="mt-3 space-y-3.5 text-[15px] leading-relaxed">
            {SUMMARY.map(({ title, text }) => (
              <li key={title}>
                <strong className="font-semibold">{title}</strong>{" "}
                <span className="text-soft">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-line border-t px-6 pt-4 pb-6 sm:px-8">
          <div className="flex items-start gap-3">
            <input
              id="agreement-check"
              type="checkbox"
              checked={isChecked}
              onChange={(event) => setChecked(event.target.checked)}
              className="mt-0.5 size-5 shrink-0 cursor-pointer accent-(--color-link)"
            />
            <p className="text-[15px] leading-snug">
              <label htmlFor="agreement-check" className="cursor-pointer">
                I understand that hiking has risks, and I&apos;ve read and agree to the
              </label>{" "}
              <TermsLink className="text-link font-semibold underline underline-offset-2" />
              <label
                htmlFor="agreement-check"
                className="text-soft mt-1 block cursor-pointer text-[13px]"
              >
                I&apos;m 18 or older.
              </label>
            </p>
          </div>
          <Button primary disabled={!isChecked} onClick={agree} className="mt-4 min-h-12 w-full">
            Agree and enter
          </Button>
          <p className="text-soft mt-3 text-center text-[13px]">
            You can also view the code on{" "}
            <a
              href="https://github.com/faiz-m-shaikh/TrailSight"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              GitHub
            </a>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
