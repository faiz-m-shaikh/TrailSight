"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { App } from "@/ui/App";

export default function Page() {
  // Requests already retry. Whoever comes back to an open page gets what is older than its
  // refresh time again, so that nobody plans with the forecast of yesterday.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  );
}
