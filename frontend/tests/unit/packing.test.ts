import { describe, expect, it } from "vitest";

import { packingList, type PackingInput } from "@/core/packing";

const MILD: PackingInput = {
  hours: 2, low: 16, high: 21, rainChance: 5, hazards: [], climb: 80, maxElevation: 900, litres: 1,
  finishesNearDark: false, isBeginnerGroup: false, withDog: false, water: [], isMapped: true,
  fords: 0, hasToilet: true, snow: 0, avalancheDanger: null, permit: null, entry: null, park: null,
  isSteepScramble: false, dogs: null, gear: [],
  say: {
    temperature: (celsius) => `${celsius}°`, height: (meters) => `${meters} m`,
    length: (meters) => `${meters} m`, depth: (centimetres) => `${centimetres} cm`,
    water: (litres) => `${litres} l`,
  },
}; // prettier-ignore
const names = (input: Partial<PackingInput>) =>
  packingList({ ...MILD, ...input })
    .map(({ item }) => item)
    .join(", ");

describe("packing", () => {
  it("stays short on an easy day", () => {
    expect(packingList(MILD).length).toBeLessThanOrEqual(4);
  });

  it("adds what the day calls for", () => {
    const cold = names({ hours: 9, low: -4, rainChance: 70, climb: 1100, finishesNearDark: true });
    for (const item of ["Headlamp", "Gloves", "Rain jacket", "poles"]) {
      expect(cold).toContain(item);
    }
    expect(names({ snow: 12 })).toContain("Spikes");
    expect(names({ snow: 60, avalancheDanger: 3 })).toMatch(/Snowshoes.*transceiver/);
  });

  it("adds what only this trail calls for", () => {
    expect(names({ gear: [["Gloves with grip", "steel cables"]] })).toContain("Gloves with grip");
    expect(names({ permit: "permit needed" })).toContain("Your permit");
    const water = [{ name: "Hidden Spring", along: 4200, isTreated: false }];
    expect(names({ hours: 5, water })).toContain("Water filter");
    expect(names({ hours: 5 })).toContain("All the water you need");
    expect(names({ entry: { cost: 35, per: "car", takesNationalPass: true } })).toContain("$35 a car, or your annual pass"); // prettier-ignore
  });

  it("follows the rules of the park on bear spray and dogs", () => {
    expect(names({ park: "glac" })).toContain("Bear spray");
    expect(names({ park: "yose" })).not.toContain("Bear spray");
    expect(names({ withDog: true, dogs: "no" })).toContain("Leave the dog at home");
    expect(names({ withDog: true, dogs: "leashed" })).toContain("Leash");
  });

  it("says nothing about water before the map has been read", () => {
    expect(names({ hours: 5, isMapped: false, hasToilet: false })).not.toMatch(
      /All the water|Toilet/,
    );
  });
});
