import { afterEach, describe, expect, it, vi } from "vitest";

import { modelAllowed } from "@/ai/semantic";
import {
  namedPlace,
  packingList,
  rankPassages,
  toPassages,
  understandTopics,
  type PackingInput,
} from "@/core/atlas";
import { trailFame } from "@/core/popularity";
import { createTrail } from "@/core/trail";
import { PausedError, resetCourtesy, takeTurn } from "@/data/courtesy";

it.each([
  ["What should I bring?", "pack"],
  ["what gear do i need for this", "pack"],
  ["What will I see?", "see"],
  ["Where can I stay nearby?", "stay"],
  ["any campgrounds close by", "stay"],
  ["Do I need a permit?", "permit"],
  ["is there a lottery", "permit"],
  ["Is it hard?", "difficulty"],
  ["can my kids do it", "difficulty"],
  ["can i bring my dog", "dogs"],
  ["When should I start?", "timing"],
  ["will it rain tomorrow", "weather"],
  ["are there bears", "safety"],
  ["Where is the nearest hospital?", "help"],
  ["show me pictures", "photos"],
  ["Walk it in 3D", "explore"],
  ["Where can I see the aurora tonight?", "sky"],
  ["how do I get there", "access"],
  ["where can I refill water", "water"],
  ["is it crowded in summer", "season"],
])("understands %s", (question, topic) => {
  const topics = understandTopics(question)
    .slice(0, 2)
    .map((found) => found.topic);
  expect(topics).toContain(topic);
});

it("finds the place a question names", () => {
  expect(namedPlace("What should I pack for Angels Landing?")).toBe("Angels Landing");
  expect(namedPlace("do I need a permit for The Wave in Arizona?")).toBe("The Wave, Arizona");
  expect(namedPlace("where can I stay near Zion")).toBe("Zion");
  expect(namedPlace("should I go on Saturday?")).toBeNull();
});

describe("packing", () => {
  const mild: PackingInput = {
    hours: 2, low: 16, high: 21, rainChance: 5, snowDepthLikely: false, hazards: [], climb: 80,
    maxElevation: 900, litres: 1, finishesNearDark: false, hasWaterOnRoute: false,
    isBeginnerGroup: false, withDog: false,
    say: { temperature: (celsius) => `${celsius}°`, height: (meters) => `${meters} m` },
  }; // prettier-ignore
  const names = (input: PackingInput) =>
    packingList(input)
      .map(({ item }) => item)
      .join(" ");

  it("stays short on an easy day", () => {
    expect(packingList(mild).length).toBeLessThanOrEqual(4);
  });
  it("adds what the day calls for", () => {
    const hard = names({
      ...mild,
      hours: 9,
      low: -4,
      rainChance: 70,
      climb: 1100,
      maxElevation: 3100,
      finishesNearDark: true,
      withDog: true,
    });
    for (const item of ["Headlamp", "Gloves", "Rain jacket", "poles", "Leash", "Sunscreen"])
      expect(hard).toContain(item);
  });
});

it("quotes the passage that answers, not the introduction", () => {
  const passages = toPassages([
    {
      page: "The Wave",
      heading: "About",
      url: "a",
      text: "The Wave is a sandstone formation located near the border. It is known among hikers and photographers for its colourful forms.",
    },
    {
      page: "The Wave",
      heading: "Access policy",
      url: "b",
      text: "Visitors must hold a permit, and a daily lottery decides who gets one. Only sixty four people may enter each day.",
    },
  ]);
  expect(rankPassages("do I need a permit", passages, "permit")[0].passage.url).toBe("b");
  expect(rankPassages("zebra", passages)).toEqual([]);
});

it("ranks trails by how many people read about them", () => {
  const trail = (id: string, name: string, latitude: number) =>
    createTrail(
      id,
      name,
      [
        [
          [-112.95, latitude],
          [-112.95, latitude + 0.01],
        ],
      ],
      [],
    );
  const sights = [
    { title: "Angels Landing", views: 30_000, latitude: 37.26, longitude: -112.95 },
    { title: "Zion National Park", views: 90_000, latitude: 37.3, longitude: -112.95 },
  ];
  expect(trailFame(trail("w1", "Angels Landing Trail", 37.26), sights).fame).toBeGreaterThanOrEqual(
    30_000,
  );
  expect(trailFame(trail("w2", "Service Path", 37.3), sights).fame).toBe(0);
});

describe("courtesy to shared services", () => {
  const url = "https://overpass-api.de/api/interpreter";
  afterEach(() => {
    vi.useRealTimers();
    resetCourtesy();
  });

  it("sends one request at a time to volunteer servers", async () => {
    vi.useFakeTimers();
    let [active, most] = [0, 0];
    const request = async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 100));
      active -= 1;
      return new Response("ok");
    };
    const all = Promise.all([1, 2, 3].map(() => takeTurn(url, undefined, request)));
    await vi.runAllTimersAsync();
    await all;
    expect(most).toBe(1);
  });

  it("stops asking when a service says it is busy", async () => {
    const request = vi.fn(async () => new Response("", { status: 429 }));
    await takeTurn(url, undefined, request);
    await expect(takeTurn(url, undefined, request)).rejects.toBeInstanceOf(PausedError);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

it("never loads the language model without workers", () => {
  expect(modelAllowed()).toBe(false);
});
