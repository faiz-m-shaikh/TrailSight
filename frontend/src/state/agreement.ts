"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";

import { TERMS_VERSION } from "@/core/terms";

const agreementSchema = z.object({ version: z.string(), at: z.iso.datetime() });

interface AgreementState {
  /** The terms that were agreed to in this browser, and when. */
  agreement: z.infer<typeof agreementSchema> | null;
  agree: () => void;
}

export const useAgreement = create<AgreementState>()(
  persist(
    (set) => ({
      agreement: null,
      agree: () => set({ agreement: { version: TERMS_VERSION, at: new Date().toISOString() } }),
    }),
    {
      name: "trailsight-terms",
      // Restored after the first render, like the settings.
      skipHydration: true,
      merge: (stored, current) => {
        const parsed = z.object({ agreement: agreementSchema }).safeParse(stored);
        return parsed.success ? { ...current, ...parsed.data } : current;
      },
    },
  ),
);

/** An agreement to an older text does not count. */
export const hasAgreed = ({ agreement }: AgreementState) => agreement?.version === TERMS_VERSION;
