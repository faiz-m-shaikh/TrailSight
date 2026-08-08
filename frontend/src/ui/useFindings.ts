"use client";

import { AIR_NAMES } from "@/core/air";
import type { Coordinates, Line } from "@/core/geo";
import type { GroundState } from "@/core/ground";
import { byUrgency, isUrgent, mentions } from "@/core/parks";
import { DANGER } from "@/data/avalanche";
import { inUnitedStates } from "@/data/safety";
import { useSettings, type Units } from "@/state/settings";
import * as f from "./format";
import {
  useAir, useAlerts, useAvalanche, useDisasters, useEuropeanWarnings, useFires, useHeat, useGround, useLand, usePark, useRiver,
  useSnowStation, type Hike,
} from "./useHike"; // prettier-ignore

/** `stop` can rule a hike out, `care` changes the plan, `none` only informs. */
export type Tone = "stop" | "care" | "none" | "good";

export interface Finding {
  id: string;
  tone: Tone;
  title: string;
  text: string;
  /** The full wording, for whoever opens it. */
  more?: string;
  source: string;
  url?: string;
}

/** What conditions are looked up for: a trail, or just a place. */
export interface Site {
  at: Coordinates;
  line: Line;
  names: string[];
  elevation: number | null;
}

const HIGH_AVALANCHE = 3;
const [CLOSE_FIRE_M, WET_MM] = [8_000, 15];
/** The first level of the European services, "be aware". */
const YELLOW = 2;
const ORDER: Tone[] = ["stop", "care", "none", "good"];
const NWS = "National Weather Service";
const GROUND_TONES: Record<GroundState["level"], Tone> = { good: "good", care: "care", gear: "stop" }; // prettier-ignore

/** Everything besides the forecast that decides whether to go, the most serious first. */
export function useFindings(site: Site, ground: Finding[] = []) {
  const { at, line, names, elevation } = site;
  const units = useSettings((state) => state.units);
  const isCovered = inUnitedStates(at);
  const alerts = useAlerts(at);
  const european = useEuropeanWarnings(at, alerts.data === null);
  const disasters = useDisasters(at);
  const heat = useHeat(at);
  const park = usePark(at);
  const land = useLand(at, line);
  const fires = useFires(at, line);
  const avalanche = useAvalanche(at);
  const river = useRiver(at);
  const station = useSnowStation(at, elevation);
  const air = useAir(at);
  const found: Finding[] = [];
  const add = (finding: Finding | false | null | undefined) => finding && found.push(finding);

  for (const alert of alerts.data ?? []) {
    add({
      id: alert.id,
      tone: alert.severity === "Minor" ? "care" : "stop",
      title: alert.event,
      text: alert.ends ? `Until ${f.dayTime(alert.ends)}.` : "In force now.",
      more: [alert.description, alert.instruction].filter(Boolean).join("\n\n"),
      source: alert.sender,
    });
  }
  add(
    alerts.data?.length === 0 && {
      id: "alerts",
      tone: "good",
      title: "No weather warnings",
      text: "None in force right now.",
      source: at.latitude > 49 && !isAlaska(at) ? CANADA : NWS,
    },
  );
  const copied = alerts.data === null ? european.data : null;
  for (const [index, warning] of (copied?.warnings ?? []).entries()) {
    add({
      id: `european-${index}`,
      tone: warning.level > YELLOW ? "stop" : "care",
      title: warning.event,
      text: `Until ${f.dayTime(warning.ends)}. As known at ${f.clock(copied!.updated)}.`,
      more: warning.text,
      source: `${warning.sender}, through MeteoAlarm`,
    });
  }
  add(
    copied?.warnings.length === 0 && {
      id: "alerts",
      tone: "good",
      title: "No weather warnings",
      text: `None in force at ${f.clock(copied.updated)}. There may be newer ones.`,
      source: "MeteoAlarm",
    },
  );
  add(
    alerts.data === null &&
      european.data === null && {
        id: "alerts",
        tone: "none",
        title: "Check the local weather warnings",
        text: "The warnings of this country cannot be shown here.",
        source: "World Meteorological Organization",
      },
  );
  for (const event of disasters.data ?? []) {
    add({
      id: `disaster-${event.id}`,
      tone: event.isRed ? "stop" : "care",
      title: event.name,
      text: `${f.length(event.distance, units)} away. ${event.isRed ? "Red" : "Orange"} alert.`,
      source: "GDACS, United Nations and European Commission",
    });
  }

  if (park.data) {
    const source = park.data.name;
    const urgent = byUrgency(park.data.alerts, names[0]).filter(isUrgent);
    const [own, ...followed] = names;
    const here = urgent.flatMap((alert) => {
      if (mentions(alert, own)) return [{ alert, named: own }];
      const named = followed.find((name) => mentions(alert, name));
      return named ? [{ alert, named }] : [];
    });
    for (const { alert, named } of here) {
      const isOwn = named === own;
      add({
        id: alert.title,
        tone: isOwn ? "stop" : "care",
        title: alert.title,
        text: isOwn
          ? "A park notice that names this trail."
          : `Names the ${named}, which this hike follows in part. Check which part is meant.`,
        more: alert.text,
        source,
      });
    }
    const others = urgent.length - here.length;
    // With a notice for this trail above, "no closures" would be plainly wrong.
    add(
      (others > 0 || here.length === 0) && {
        id: "park",
        tone: others > 0 ? "care" : "good",
        title: others > 0 ? `${others} ${others === 1 ? "closure or danger notice" : "closures and danger notices"} in the park` : "No closures posted", // prettier-ignore
        text: others > 0 ? "None names this trail, but the way there can be affected. Read them below." : "By the park itself.", // prettier-ignore
        source,
      },
    );
  }

  for (const nation of land.data ?? []) {
    add({
      id: `nation-${nation}`,
      tone: "care",
      title: `Tribal land: ${nation}`,
      text: "The nation decides who may enter. Ask for its rules and permits before you go.",
      source: isCovered ? "Bureau of Indian Affairs" : "Natural Resources Canada",
    });
  }

  add(
    avalanche.data && {
      id: "avalanche",
      tone: avalanche.data.level >= HIGH_AVALANCHE ? "stop" : "care",
      title: `Avalanche danger ${avalanche.data.level} of 5: ${DANGER[avalanche.data.level].toLowerCase()}`, // prettier-ignore
      text: avalanche.data.advice || "For steep, snowy slopes today.",
      source: avalanche.data.center,
    },
  );

  const fire = fires.data?.[0];
  add(
    fires.data && {
      id: "fire",
      tone: !fire ? "good" : fire.distance < CLOSE_FIRE_M ? "stop" : "care",
      title: fire ? `Wildfire ${f.length(fire.distance, units)} away` : "No wildfires nearby",
      text: fire
        ? `${fire.fire.name}${fire.fire.containedPercent === null ? "" : `, ${fire.fire.containedPercent}% contained`}.`
        : `None mapped within ${f.length(40_000, units)}.`,
      source: "National Interagency Fire Center",
    },
  );

  add(
    heat.data && {
      id: "heat",
      tone: heat.data.count > 0 ? "care" : "good",
      title: heat.data.count > 0 ? "Fire or heat seen from space" : "No fires seen from space",
      text:
        heat.data.count > 0
          ? `${heat.data.count === 1 ? "One spot" : `${heat.data.count} spots`} in the past day, the nearest ${f.length(heat.data.nearest, units)} away. It can also be farming or industry.`
          : `None within ${f.length(15_000, units)} in the past day.`,
      source: "NASA FIRMS",
    },
  );

  const measured = station.data;
  add(
    measured && {
      id: "snow-station",
      tone: measured.depth >= 5 ? "care" : "good",
      title: measured.depth >= 1 ? `${f.depth(measured.depth, units)} of snow measured` : "No snow on the ground", // prettier-ignore
      text: `At ${measured.name}, ${f.height(measured.elevation, units)} high and ${f.length(measured.distance, units)} away, on ${shortDate(measured.date)}.`,
      source: "USDA SNOTEL station",
    },
  );
  const flow = river.data;
  add(
    flow && {
      id: "river",
      tone: flow.level === "extreme" ? "stop" : flow.level === "high" ? "care" : flow.level ? "good" : "none", // prettier-ignore
      title: flow.level ? RIVER_TITLES[flow.level] : "River gauge nearby",
      text: `${flow.name}, ${f.length(flow.distance, units)} away: ${discharge(flow.discharge, units)}${flow.timesUsual !== null ? `, ${times(flow.timesUsual)}` : ""}.`, // prettier-ignore
      source: "USGS stream gauge",
    },
  );
  add(
    air.data && {
      id: "air",
      tone: air.data.category === 1 ? "good" : air.data.category < 4 ? "care" : "stop",
      title: AIR_NAMES[air.data.category],
      text: "Outdoors, right now.",
      source: air.data.isOfficial
        ? "EPA AirNow"
        : "Copernicus Atmosphere Monitoring Service", // prettier-ignore
    },
  );

  // Silence would look like good news, so whatever did not answer is named.
  const checks: [string, { isError: boolean; isLoading: boolean }][] = [
    ["Weather warnings", alerts.isError ? alerts : european], ["Disaster alerts", disasters],
    ["Fires seen from space", heat], ["Park notices", park], ["Tribal land", land],
    ["Wildfires", fires], ["Avalanche danger", avalanche], ["River levels", river],
    ["Snow stations", station], ["Air quality", air],
  ]; // prettier-ignore
  return {
    findings: [...ground, ...found].toSorted(
      (a, b) => ORDER.indexOf(a.tone) - ORDER.indexOf(b.tone),
    ),
    missing: checks.filter(([, check]) => check.isError).map(([name]) => name),
    isLoading: checks.some(([, check]) => check.isLoading),
    uncovered: uncoveredAt(at),
  };
}

/** What the forecast model says about the path itself, which only exists for a trail. */
export function useGroundFindings(hike: Hike, day: number): Finding[] {
  const units = useSettings((state) => state.units);
  const { data } = useGround(hike, day);
  const fords = hike.facilities.filter(({ kind }) => kind === "ford").length;
  const isWet = (data?.rain ?? 0) > WET_MM;
  const findings: Finding[] = [];
  if (data) {
    findings.push({
      id: "ground",
      tone: GROUND_TONES[data.level],
      title: data.title,
      text: `${data.advice} ${describeGround(data, units)}`.trim(),
      source: "Estimated from the weather model",
    });
  }
  if (fords > 0) {
    findings.push({
      id: "fords",
      tone: isWet ? "care" : "none",
      title: fords === 1 ? "One stream crossing" : `${fords} stream crossings`,
      text: isWet
        ? "Without a bridge, and they can run high after the recent rain."
        : "Without a bridge. Usually easy when it has been dry.",
      source: "OpenStreetMap",
    });
  }
  return findings;
}

const CANADA = "Environment and Climate Change Canada";
const isAlaska = ({ longitude }: Coordinates) => longitude < -141;
/** What no source reports for a country, said openly so that it does not pass for good news. */
function uncoveredAt(at: Coordinates): string[] {
  if (inUnitedStates(at)) return [];
  return ["trail and park closures", "river levels", "measured snow"];
}

const RIVER_TITLES = {
  low: "Rivers are low",
  usual: "Rivers at their usual level",
  high: "Rivers higher than usual",
  extreme: "Rivers very high",
};
const CUBIC_FEET = 35.3147;
const discharge = (cubicMetres: number, units: Units) => {
  const value = units === "metric" ? cubicMetres : cubicMetres * CUBIC_FEET;
  const text = value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString("en");
  return `${text} ${units === "metric" ? "m³" : "cubic feet"} a second`;
};
const times = (ratio: number) =>
  ratio > 0.8 && ratio < 1.25
    ? "about the usual for the date"
    : `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)} times the usual for the date`;
const shortDate = (date: string) =>
  new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "long", timeZone: "UTC" }); // prettier-ignore

function describeGround({ snow, rain }: GroundState, units: Units): string {
  const [low, high] = (snow ?? [0, 0]).map((depth) => f.depth(depth, units));
  const depth =
    !snow || snow[1] < 1
      ? ""
      : low === high
        ? `About ${high} of snow.`
        : low === f.depth(0, units)
          ? `Up to ${high} of snow at the highest point.`
          : `${low} to ${high} of snow between the lowest and highest point.`;
  const wet = rain >= 1 ? `${f.rain(rain, units)} of rain in the three days before.` : "";
  return [depth, wet].filter(Boolean).join(" ");
}
