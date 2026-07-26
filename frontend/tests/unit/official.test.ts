import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { airCategory } from "@/core/air";
import { compareFlow } from "@/core/flow";
import { readLink, trailLink } from "@/core/share";
import type { Forecast, Hour } from "@/core/weather";
import { fetchAvalanche } from "@/data/avalanche";
import { fetchEuropeanWarnings } from "@/data/hazards";
import { loadHikes } from "@/data/hikes";
import { fetchNations } from "@/data/land";
import { withOfficialWind } from "@/data/officialForecast";
import { fetchAlerts } from "@/data/safety";

type Answer = (url: string) => unknown;
let answer: Answer;
beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const isPublished = url.startsWith("/data/") && !url.startsWith("/data/hazards/");
    if (isPublished) return new Response(readFileSync(`public${url}`));
    const body = answer(decodeURIComponent(url));
    return new Response(JSON.stringify(body), { status: body === undefined ? 404 : 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

it("rates a river against the same day in other years", () => {
  const [percentiles, values] = [[25, 50, 75, 95], [40, 50, 60, 90]]; // prettier-ignore
  expect(compareFlow(50, percentiles, values)).toEqual({ level: "usual", timesUsual: 1 });
  expect(compareFlow(75, percentiles, values).level).toBe("high");
  expect(compareFlow(200, percentiles, values)).toEqual({ level: "extreme", timesUsual: 4 });
  expect(compareFlow(10, percentiles, values).level).toBe("low");
  expect(compareFlow(10, [], []).level).toBeNull();
});

it("sorts air quality into the official steps", () => {
  expect([20, 50, 51, 150, 151, 250, 400].map(airCategory)).toEqual([1, 1, 2, 3, 4, 5, 6]);
});

const HAVASUPAI = { latitude: 36.2552, longitude: -112.698 };
const LINE: [number, number][] = [[-112.698, 36.2552], [-112.69, 36.25]]; // prettier-ignore

it("names the nations whose land a route crosses", async () => {
  answer = () => ({ features: [{ properties: { LARNAME: "Havasupai" } }] });
  expect(await fetchNations(HAVASUPAI, LINE)).toEqual(["Havasupai"]);
});

it("claims nothing about land where no record exists", async () => {
  answer = () => expect.unreachable();
  expect(await fetchNations({ latitude: 46, longitude: 7.7 }, LINE)).toBeNull();
});

it("fails out loud when a land service does not answer", async () => {
  answer = () => undefined;
  await expect(fetchNations(HAVASUPAI, LINE)).rejects.toThrow("is not responding");
});

it("uses the official wind where it is stronger", async () => {
  const [first, second] = [Date.parse("2026-12-30T06:00:00Z"), Date.parse("2026-12-30T07:00:00Z")]; // prettier-ignore
  const hours = [first, second].map((time) => ({ time, wind: 40, gust: 70 }) as Hour);
  answer = (url) =>
    url.includes("/points/")
      ? { properties: { forecast: "https://api.weather.gov/f", forecastGridData: "https://api.weather.gov/g" } } // prettier-ignore
      : {
          properties: {
            windSpeed: { values: [{ validTime: "2026-12-30T05:00:00+00:00/PT3H", value: 30 }] },
            windGust: { values: [{ validTime: "2026-12-30T06:00:00+00:00/PT1H", value: 161 }] },
          },
        };
  const washington = { latitude: 44.2706, longitude: -71.3033 };
  const { hours: raised } = await withOfficialWind({ hours } as Forecast, washington);
  expect(raised.map(({ wind, gust }) => [wind, gust])).toEqual([[40, 161], [40, 70]]); // prettier-ignore
});

it("reads the avalanche danger of a European valley", async () => {
  const chamonix = { latitude: 45.92, longitude: 6.87 };
  answer = (url) => (url.includes("eaws_bulletins") ? { maxDangerRatings: { "FR-03": 3 } } : undefined); // prettier-ignore
  expect(await fetchAvalanche(chamonix)).toMatchObject({ level: 3 });
  answer = () => undefined;
  expect(await fetchAvalanche(chamonix)).toBeNull();
});
