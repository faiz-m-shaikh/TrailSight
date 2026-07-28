/** The weather views a person can choose between. One is shown at a time. */

export const VIEW_IDS = ["rain", "wind", "temperature", "snow", "aurora"] as const;
export type ViewId = (typeof VIEW_IDS)[number];
export type FieldId =
  "temperature" | "wind" | "precipitation" | "cloud" | "snow_depth" | "steering";
export type ObservedId = "radar";

export interface Ramp {
  unit: string;
  /** Value and #RRGGBBAA colour, from low to high. */
  stops: readonly (readonly [value: number, color: string])[];
}

export interface WeatherView {
  id: ViewId;
  name: string;
  field: FieldId;
  ramp: Ramp;
  /** Second ramp for precipitation that falls as snow. */
  snowRamp?: Ramp;
  observed?: ObservedId;
  /** Carried along by the wind aloft between model hours. */
  drifts?: boolean;
}

export const VIEWS: Record<ViewId, WeatherView> = {
  rain: {
    id: "rain",
    name: "Rain",
    field: "precipitation",
    observed: "radar",
    drifts: true,
    ramp: {
      unit: "mm/h",
      stops: [
        [0, "#4fc3d900"],
        [0.15, "#4fc3d952"],
        [1, "#3fa9d699"],
        [4, "#3b7fcbbd"],
        [10, "#5560c2c4"],
        [30, "#8a4bb0d6"],
      ],
    },
    snowRamp: {
      unit: "mm/h",
      stops: [
        [0, "#b3a7ee00"],
        [0.15, "#b3a7ee57"],
        [1, "#a08fe699"],
        [4, "#866fd8ad"],
        [30, "#6748bbcc"],
      ],
    },
  },
  wind: {
    id: "wind",
    name: "Wind",
    field: "wind",
    ramp: {
      unit: "km/h",
      stops: [
        [0, "#5aa7a000"],
        [12, "#5aa7a04d"],
        [25, "#8fbf5a8c"],
        [40, "#e8b93cb8"],
        [60, "#e0662fd0"],
        [90, "#a3246fe0"],
      ],
    },
  },
  temperature: {
    id: "temperature",
    name: "Temperature",
    field: "temperature",
    ramp: {
      unit: "°C",
      stops: [
        [-30, "#5e3c99c4"],
        [-15, "#4575b4c4"],
        [0, "#91cfe6c0"],
        [8, "#d5ebd0b8"],
        [16, "#fee090c0"],
        [25, "#f58f4ec8"],
        [34, "#d73027cc"],
        [42, "#7f0d1fd4"],
      ],
    },
  },
  snow: {
    id: "snow",
    name: "Snow depth",
    field: "snow_depth",
    ramp: {
      unit: "cm",
      stops: [
        [0, "#8fd0ea00"],
        [3, "#8fd0ea5c"],
        [20, "#6cb6e385"],
        [70, "#5593d6a6"],
        [140, "#5f74cbba"],
        [250, "#7f5fc0cc"],
      ],
    },
  },
  aurora: {
    id: "aurora",
    name: "Aurora",
    field: "cloud",
    ramp: {
      unit: "viewing index",
      stops: [
        [0, "#38d6a000"],
        [5, "#38d6a04d"],
        [20, "#35cfa494"],
        [45, "#45c3bcb8"],
        [70, "#7f93e0c7"],
        [100, "#ad6fe0d6"],
      ],
    },
  },
};

export type Rgba = [number, number, number, number];

export function parseColor(hex: string): Rgba {
  const channel = (start: number) => parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5), hex.length > 7 ? channel(7) : 255];
}

export function rampColor(ramp: Ramp, value: number): Rgba {
  const upper = ramp.stops.findIndex(([stop]) => stop >= value);
  if (upper === 0) return parseColor(ramp.stops[0][1]);
  if (upper === -1) return parseColor(ramp.stops[ramp.stops.length - 1][1]);
  const [[low, from], [high, to]] = [ramp.stops[upper - 1], ramp.stops[upper]];
  const t = (value - low) / (high - low);
  const [a, b] = [parseColor(from), parseColor(to)];
  return a.map((channel, i) => Math.round(channel + (b[i] - channel) * t)) as Rgba;
}

export const rampRange = ({ stops }: Ramp): [low: number, high: number] => [
  stops[0][0],
  stops[stops.length - 1][0],
];
