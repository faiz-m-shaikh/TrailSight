import { expect, it } from "vitest";

import { comparedNames, directTopic, readTrailWishes, spokenDistance } from "@/core/questions";

it.each([
  ["How long is it?", "length"],
  ["How long does it take?", "timing"],
  ["When should I start?", "timing"],
  ["Is it a loop?", "length"],
  ["How high is the highest point?", "height"],
  ["How much elevation gain?", "height"],
  ["When is sunset?", "sun"],
  ["Is there cell service?", "signal"],
  ["Can I bring my dog?", "dogs"],
  ["What should I bring?", "pack"],
  ["Pack for my dog too", "pack"],
  ["What is the best trail here?", "trails"],
  ["Show me easy trails under 5 km", "trails"],
  ["Which trails are good for kids?", "trails"],
  ["Which mountains will I pass?", "features"],
  ["Are there waterfalls here?", "features"],
  ["Is there a shuttle?", "transit"],
  ["How much water should I bring for a 10 mile hike?", "thirst"],
  ["Do I need a permit?", "permit"],
  ["How much does it cost to enter?", "permit"],
  ["Is anything closed?", "closures"],
  ["hello", "chat"],
  ["Compare Angels Landing and Observation Point", "compare"],
  ["Who first climbed it?", null],
  ["What do I do if I see a bear?", null],
])("“%s” asks about %s", (question, topic) => {
  expect(directTopic(question)).toBe(topic);
});

it("reads distances in miles and kilometres", () => {
  expect(spokenDistance("a 10 mile hike")).toBeCloseTo(16_093, 0);
  expect(spokenDistance("under 5 km")).toBe(5000);
  expect(spokenDistance("a hike")).toBeNull();
});

it("reads what kind of trail someone wants", () => {
  expect(readTrailWishes("easy trails under 5 km for kids with a waterfall")).toMatchObject({
    longest: 5000,
    difficulty: "easy",
    kids: true,
    feature: "waterfall",
  });
});

it("finds the two names to compare", () => {
  expect(comparedNames("Compare Angels Landing and Observation Point")).toEqual([
    "Angels Landing",
    "Observation Point",
  ]);
  expect(comparedNames("compare trails")).toBeNull();
});
