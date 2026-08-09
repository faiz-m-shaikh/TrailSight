import { describe, expect, it } from "vitest";

import { distance, lineLength, type Line } from "@/core/geo";
import type { ProfilePoint } from "@/core/hike";
import { Track, frameAt, planFrames, pointAt, previewSeconds } from "@/core/tour";
import { createTiltLimit } from "@/map/camera";

/** Up a slope in 12 tight bends. */
const SWITCHBACKS: Line = Array.from({ length: 25 }, (_, i) => [
  -112.95 + (i % 2) * 0.0004,
  37.27 + i * 0.0001,
]);
const profileOf = (line: Line): ProfilePoint[] => {
  const total = lineLength(line);
  return [0, 0.5, 1].map((share) => ({ along: share * total, elevation: 1000 + share * 200, position: line[0] })); // prettier-ignore
};

describe("a preview", () => {
  it("takes longer for longer trails, within reason", () => {
    const seconds = [1, 3, 10, 30, 200].map((km) => previewSeconds(km * 1000));
    expect(seconds).toEqual(seconds.toSorted((a, b) => a - b));
    expect(seconds[0]).toBeGreaterThan(15);
    expect(seconds.at(-1)).toBeLessThanOrEqual(80);
  });

  it("keeps the dot on every bend of the trail", () => {
    const track = new Track(SWITCHBACKS, profileOf(SWITCHBACKS));
    const total = lineLength(SWITCHBACKS);
    let along = 0;
    SWITCHBACKS.forEach((corner, i) => {
      if (i > 0) along += distance(SWITCHBACKS[i - 1], corner);
      expect(distance(track.positionAt(along / total), corner)).toBeLessThan(0.5);
    });
  });

  it("turns the camera slowly even where the trail zigzags", () => {
    const frames = planFrames(new Track(SWITCHBACKS, profileOf(SWITCHBACKS)));
    for (let i = 1; i < frames.length; i++) {
      expect(Math.abs(frames[i].bearing - frames[i - 1].bearing)).toBeLessThan(2);
    }
    expect(frameAt(frames, 1).center[1]).toBeCloseTo(SWITCHBACKS.at(-1)![1], 5);
  });

  it("reads heights between the points of the profile", () => {
    expect(pointAt(profileOf(SWITCHBACKS), 0.25).elevation).toBeCloseTo(1050);
  });
});

describe("the tilt of the map", () => {
  it("goes flat for the whole world and comes back up close", () => {
    const limit = createTiltLimit();
    expect(limit({ zoom: 12, pitch: 60 }).pitch).toBe(60);
    expect(limit({ zoom: 3, pitch: 60 }).pitch).toBe(0);
    // The map goes on from what it was given.
    expect(limit({ zoom: 3, pitch: 0 }).pitch).toBe(0);
    expect(limit({ zoom: 12, pitch: 0 }).pitch).toBe(60);
  });
});
