"use client";

import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { WeatherProvider } from "@/map/WeatherProvider";
import { useApp, usePick } from "@/state/app";
import { hasAgreed, useAgreement } from "@/state/agreement";
import { useSettings } from "@/state/settings";
import { useTour } from "@/state/tour";
import { useComparison } from "@/state/comparison";
import { useRoute } from "@/state/route";
import { keepSite } from "@/data/offline";
import { siteUrl } from "@/data/site";
import { Agreement } from "./Agreement";
import { ShareMenu } from "./share";
import { Home } from "./Home";
import { Mark } from "./Mark";
import { useBackButton } from "./useBackButton";
import { useTheme, type Theme } from "./useTheme";
import { BasemapSwitch, MapCredit, MapTools, Timeline } from "./MapControls";
import { readLink } from "@/core/share";
import { reopen } from "./openTrail";
import { DarkSkyScale } from "./DarkSkyScale";
import { SettingsMenu } from "./SettingsMenu";
import { TourCover, Walkthrough } from "./Walkthrough";
import { CompareTray, CompareView } from "./Compare";
import { RouteBuilder } from "./RouteBuilder";
import { Sheet } from "./Sheet";
import { PlaceView } from "./PlaceView";
import { Search } from "./Search";
import { SourcesTab } from "./SourcesTab";
import { TrailBar } from "./TrailBar";
import { TrailView } from "./TrailView";

const MapCanvas = dynamic(() => import("@/map/MapCanvas"), { ssr: false });

const READING_PX = 60;

/**
 * Nothing of the site is there before someone has agreed to the terms, so there is nothing to get
 * to by another address, a shared link or by taking the question off the screen.
 */
export function App() {
  const [ready, setReady] = useState(false);
  const theme = useTheme();
  const isAgreed = useAgreement(hasAgreed);
  useEffect(() => {
    void Promise.all(
      [useSettings, useRoute, useAgreement].map((store) => store.persist.rehydrate()),
    ).then(() => setReady(true));
  }, []);
  if (!ready) return <noscript>TrailSight needs JavaScript to show its map.</noscript>;
  return isAgreed ? <Site theme={theme} /> : <Agreement theme={theme} />;
}

function Site({ theme }: { theme: Theme }) {
  const { tab, setTab, setSheet, place, trail, weather, sheet, openPlace } = usePick(
    "tab", "setTab", "setSheet", "place", "trail", "weather", "sheet", "openPlace",
  ); // prettier-ignore
  const client = useQueryClient();
  const isDrawing = useRoute((state) => state.drawing);
  const isComparing = useComparison((state) => state.open);
  const isTouring = useTour((state) => state.tour !== null);
  const isSearching = useApp((state) => state.isSearching);
  const isOnline = useOnline();
  useOfflineSupport();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const shared = readLink(location.href);
    if (shared) void reopen(client, { ...shared, region: "", kind: "trail" });
  }, [client]);

  useBackButton(isDrawing || isComparing || isTouring || tab !== "hike" || !!trail || !!place);

  const page = isDrawing
    ? "draw"
    : isComparing
      ? "compare"
      : tab !== "hike"
        ? tab
        : (trail?.id ?? (place ? `${place.name}${place.latitude}` : "home"));
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [page]);

  const goHome = () => {
    openPlace(null);
    setTab("hike");
  };
  const header = (
    <>
      <button
        type="button"
        onClick={goHome}
        className="mb-3 hidden items-center gap-2.5 text-[19px] font-bold tracking-tight md:flex"
      >
        <Mark className="size-8" /> TrailSight
      </button>
      {/* The comparison has a search of its own, and two would only confuse. */}
      <div hidden={page === "compare"} className="flex items-start gap-2 [&[hidden]]:hidden">
        <button type="button" aria-label="TrailSight home" onClick={goHome} className="md:hidden">
          <Mark className="mt-1 size-10" />
        </button>
        <div className="min-w-0 flex-1">
          <Search />
        </div>
      </div>
      {page !== "compare" && <div className="h-3" />}
    </>
  );
  return (
    <WeatherProvider>
      <div className="relative h-dvh overflow-clip">
        <h1 className="sr-only">TrailSight, a map for planning hikes</h1>
        <main aria-label="Map" className="absolute inset-0">
          <MapCanvas theme={theme} />
          <TourCover />
        </main>
        <div
          className={`${isTouring ? "inset-0 flex flex-col justify-end p-3" : `over-sheet inset-x-0 top-0 p-3 md:bottom-0 md:left-[432px] ${sheet === "full" ? "max-md:invisible" : ""}`} pointer-events-none absolute flex flex-col justify-between gap-2 [&_:is(button,a,input,section)]:pointer-events-auto`}
        >
          {isTouring ? (
            <>
              <Walkthrough />
              <div className="self-center">
                <MapCredit />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-start justify-end gap-2">
                <SettingsMenu />
              </div>
              <div className="flex min-h-0 flex-col justify-end gap-2">
                <Notice />
                <div className="flex items-end justify-end gap-2">
                  <BasemapSwitch theme={theme} />
                  <div className={weather || isDrawing ? "max-md:hidden" : ""}>
                    <MapTools />
                  </div>
                </div>
                <Timeline />
                <DarkSkyScale />
                <div className="self-end">
                  <MapCredit />
                </div>
              </div>
            </>
          )}
        </div>
        <Sheet header={header} isHidden={isTouring}>
          {!isOnline && (
            <p
              role="status"
              className="bg-caution text-accentink rise px-5 py-2 text-[14px] font-semibold"
            >
              No connection. Showing what is saved, so the forecast may be old.
            </p>
          )}
          <div
            ref={scroller}
            // Whoever starts reading on a phone gets the room for it.
            onScroll={({ currentTarget }) =>
              sheet === "half" && currentTarget.scrollTop > READING_PX && setSheet("full")
            }
            // Search results take the place of the page instead of covering part of it.
            hidden={isSearching}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <div key={page} className="rise">
              {page === "draw" ? (
                <RouteBuilder />
              ) : page === "compare" ? (
                <CompareView />
              ) : tab === "sources" ? (
                <SourcesTab />
              ) : trail ? (
                <TrailView opened={trail} />
              ) : place ? (
                <PlaceView place={place} />
              ) : (
                <Home />
              )}
            </div>
          </div>
          {!isSearching && page !== "compare" && page !== "draw" && <CompareTray />}
          {!isSearching && trail && page === trail.id && <TrailBar key={trail.id} trail={trail} />}
        </Sheet>
      </div>
      <ShareMenu />
    </WeatherProvider>
  );
}

const NOTICE_MS = 2600;

/** A short confirmation that something happened. */
function Notice() {
  const notice = useApp((state) => state.notice);
  const notify = useApp((state) => state.notify);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, notify]);
  return (
    <div role="status" className="self-center">
      {notice && (
        <p
          key={notice}
          className="pop flex items-center gap-2 rounded-full bg-[#0b121b] py-2.5 pr-5 pl-3.5 text-[14px] font-semibold text-[#f3f6f9] shadow-lg"
        >
          <svg viewBox="0 0 20 20" className="text-accent size-5" fill="none" aria-hidden="true">
            <path
              d="m4 10.500 4 4 8-9"
              pathLength="1"
              className="draw"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {notice}
        </p>
      )}
    </div>
  );
}

/** Lets the site open without a signal. Not in development, where it would serve old code. */
function useOfflineSupport(): void {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register(siteUrl("sw.js"))
      .then(() => keepSite())
      // Everything works without this, as long as there is a connection.
      .catch(() => {});
  }, []);
}

function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      addEventListener("online", listener);
      addEventListener("offline", listener);
      return () => {
        removeEventListener("online", listener);
        removeEventListener("offline", listener);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}
