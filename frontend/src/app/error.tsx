"use client";

import { Button } from "@/ui/parts";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="grid h-dvh place-items-center p-6 text-center">
      <div className="space-y-4">
        <p className="text-lg font-semibold">This page could not be displayed</p>
        <Button onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
