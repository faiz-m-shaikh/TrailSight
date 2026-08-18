"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import { TERMS, TERMS_VERSION } from "@/core/terms";
import { useSettings } from "@/state/settings";
import { useTheme } from "./useTheme";

const CHANGED = new Date(`${TERMS_VERSION}T12:00:00Z`).toLocaleDateString("en", {
  dateStyle: "long",
  timeZone: "UTC",
});

export function TermsPage() {
  useTheme();
  useEffect(() => void useSettings.persist.rehydrate(), []);
  return (
    <main className="bg-paper h-dvh overflow-y-auto">
      <article className="mx-auto max-w-[660px] px-6 pt-8 pb-20 leading-relaxed">
        <Link
          href="/"
          className="bg-wash hover:bg-line inline-flex min-h-10 items-center gap-1.5 rounded-full pr-4 pl-3 text-[14px] font-semibold"
        >
          <ArrowLeft className="size-4" /> TrailSight
        </Link>
        <h1 className="mt-8 text-[34px] leading-[1.1] font-semibold tracking-tight">
          Terms of Use
        </h1>
        <p className="text-soft mt-2">Last changed {CHANGED}</p>
        <ol className="mt-8 space-y-7">
          {TERMS.map(({ title, paragraphs }, index) => (
            <li key={title}>
              <h2 className="text-[19px] font-semibold">
                {index + 1}. {title}
              </h2>
              {paragraphs.map((text) => (
                <p key={text} className="mt-2">
                  {text}
                </p>
              ))}
            </li>
          ))}
        </ol>
        <p className="text-soft mt-10 text-[14px]">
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
      </article>
    </main>
  );
}
