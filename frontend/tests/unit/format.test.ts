import { expect, it } from "vitest";

import * as f from "@/ui/format";

it("converts the limits in advice for people who think in miles", () => {
  expect(f.inUnits("Wind chill of -20 °C or colder", "imperial")).toBe(
    "Wind chill of -4 °F or colder",
  );
  expect(f.inUnits("Gusts above 50 km/h", "imperial")).toBe("Gusts above 31 mph");
  expect(f.inUnits("Visibility under 1 km", "imperial")).toBe("Visibility under 0.6 miles");
  expect(f.inUnits("Gusts above 50 km/h", "metric")).toBe("Gusts above 50 km/h");
});

it("writes times as the browser's language does", () => {
  const morning = Date.UTC(2026, 11, 30, 12, 21);
  expect(f.clock(morning, "America/New_York").replace(/\s/g, " ")).toBe("7:21 AM");
  expect(f.hour(morning, "America/New_York").replace(/\s/g, " ")).toBe("7 AM");
});

it("gives short distances in feet or metres", () => {
  expect(f.length(30, "imperial")).toBe("100 ft");
  expect(f.length(2000, "imperial")).toBe("1.2 mi");
  expect(f.length(30, "metric")).toBe("30 m");
});
