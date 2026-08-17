import type { Metadata } from "next";

import { TermsPage } from "@/ui/TermsPage";

export const metadata: Metadata = { title: "Terms of Use, TrailSight" };

export default function Page() {
  return <TermsPage />;
}
