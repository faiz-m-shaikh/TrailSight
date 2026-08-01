/**
 * How far to trust a forecast.
 *
 * Trained in pipeline/trailsight_pipeline/trust on a year of past forecasts checked against
 * weather stations. See docs/model-card.md for how it was tested and where it falls short.
 */

import model from "./trust-model.json" with { type: "json" };
import { DAY_MS, HOUR_MS, type Hour } from "./weather.ts";

export interface RainSignals {
  /** Totals in mm for the three-hour block, and the blocks before and after it. */
  rain: number;
  rainBefore: number;
  rainAfter: number;
  humidity: number;
  cloud: number;
  temperature: number;
  leadDays: number;
}

export function rainProbability(signals: RainSignals): number {
  const { rain, rainBefore, rainAfter, cloud, temperature } = signals;
  const humidity = signals.humidity / 100;
  const base = [
    Math.sqrt(rain),
    Math.sqrt(rainBefore),
    Math.sqrt(rainAfter),
    rain > 0 ? 1 : 0,
    humidity,
    humidity ** 2,
    cloud / 100,
    temperature / 10,
  ];
  const lead = signals.leadDays / model.maxLeadDays;
  const features = [...base, ...base.map((value) => value * lead), lead];
  const logit = features.reduce(
    (sum, value, index) => sum + value * model.rain.coefficients[index],
    model.rain.intercept,
  );
  return 1 / (1 + Math.exp(-logit));
}

/** Calibrated chance of rain in the three hours around `time`, or null without enough data. */
export function rainChanceAt(hours: Hour[], time: number, now: number): number | null {
  const size = model.blockHours;
  const start = hours.findIndex((hour) => hour.time + HOUR_MS > time) - Math.floor(size / 2);
  const block = (offset: number) => hours.slice(start + offset * size, start + (offset + 1) * size);
  if (start < size || start + 2 * size > hours.length) return null;

  const mean = (values: (number | null)[]) =>
    values.some((v) => v === null) ? null : values.reduce<number>((a, b) => a + b!, 0) / size;
  const total = (values: (number | null)[]) => {
    const average = mean(values);
    return average === null ? null : average * size;
  };
  const middle = block(0);
  const signals = {
    rain: total(middle.map((h) => h.rain)),
    rainBefore: total(block(-1).map((h) => h.rain)),
    rainAfter: total(block(1).map((h) => h.rain)),
    humidity: mean(middle.map((h) => h.humidity)),
    cloud: mean(middle.map((h) => h.cloud)),
    temperature: mean(middle.map((h) => h.temperature)),
    leadDays: Math.min(Math.max((time - now) / DAY_MS, 0), model.maxLeadDays),
  };
  if (Object.values(signals).some((value) => value === null)) return null;
  return rainProbability(signals as RainSignals);
}

export type Confidence = "firm" | "fair" | "rough";

/** In words, from how the forecast error grows with time. */
export function confidenceAt(time: number, now: number): Confidence {
  const days = (time - now) / DAY_MS;
  return days < 1.5 ? "firm" : days < 3.5 ? "fair" : "rough";
}
