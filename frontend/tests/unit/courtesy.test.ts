import { afterEach, describe, expect, it, vi } from "vitest";

import { trailFame } from "@/core/popularity";
import { createTrail } from "@/core/trail";
import { PausedError, resetCourtesy, takeTurn } from "@/data/courtesy";
import { getText } from "@/data/http";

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
  const url = "https://overpass.private.coffee/api/interpreter";
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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

  it("waits for a busy service as long as it is told to", async () => {
    vi.useFakeTimers();
    const asked: number[] = [];
    vi.stubGlobal("fetch", async () => {
      asked.push(Date.now());
      return new Response("done", { status: asked.length < 3 ? 504 : 200 });
    });
    const answer = getText(url, { source: "Trails", patienceMs: 45_000 });
    await vi.runAllTimersAsync();
    expect(await answer).toBe("done");
    expect(asked[1] - asked[0]).toBeGreaterThanOrEqual(10_000);
    expect(asked[2] - asked[1]).toBeGreaterThanOrEqual(10_000);
  });

  it("gives up in the end", async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => new Response("", { status: 504 }));
    vi.stubGlobal("fetch", request);
    const answer = expect(getText(url, { source: "Trails", patienceMs: 45_000 })).rejects.toThrow(
      "Trails is busy",
    );
    await vi.runAllTimersAsync();
    await answer;
    expect(request.mock.calls.length).toBeLessThan(7);
  });
});
