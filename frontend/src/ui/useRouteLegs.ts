"use client";

import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useEffect } from "react";

import { findLeg, type Leg } from "@/data/routing";
import { useRoute } from "@/state/route";

/** Works out the legs of the drawn route and shares them with the map. */
export function useRouteLegs(): UseQueryResult<Leg>[] {
  const points = useRoute((state) => state.points);
  const setLegs = useRoute((state) => state.setLegs);
  const legs = useQueries({
    queries: points.slice(1).map((point, index) => ({
      queryKey: ["leg", points[index].position.join(), point.position.join()],
      queryFn: () => findLeg(points[index].position, point.position),
      enabled: !points[index].isSettling && !point.isSettling,
      staleTime: Infinity,
    })),
  });
  const key = legs.map(({ data, dataUpdatedAt }) => (data ? dataUpdatedAt : 0)).join();
  useEffect(() => {
    setLegs(legs.map(({ data }) => data ?? null));
    // The key changes exactly when a leg does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, points, setLegs]);
  return legs;
}
