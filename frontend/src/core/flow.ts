/** Compares a river with what it usually carries on the same day of the year. */

export type FlowLevel = "low" | "usual" | "high" | "extreme";

export interface Flow {
  /** Null when the record is too short to say. */
  level: FlowLevel | null;
  /** The middle value for this day of the year, in the unit of the measurement. */
  timesUsual: number | null;
  years: number | null;
}

const [LOW, HIGH, EXTREME] = [25, 75, 95];

export function compareFlow(
  value: number,
  percentiles: number[],
  values: number[],
): Omit<Flow, "years"> {
  const at = (percentile: number) => values[percentiles.indexOf(percentile)] as number | undefined;
  const [low, middle, high, extreme] = [at(LOW), at(50), at(HIGH), at(EXTREME)];
  if (low === undefined || middle === undefined || high === undefined) {
    return { level: null, timesUsual: null };
  }
  const level =
    extreme !== undefined && value > extreme
      ? "extreme"
      : value > high
        ? "high"
        : value < low
          ? "low"
          : "usual";
  return { level, timesUsual: middle > 0 ? value / middle : null };
}
