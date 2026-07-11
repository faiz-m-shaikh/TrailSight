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
