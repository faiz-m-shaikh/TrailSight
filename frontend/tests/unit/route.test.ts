import { beforeEach, expect, it } from "vitest";

import { joinLegs } from "@/data/routing";
import { useRoute } from "@/state/route";

const route = () => useRoute.getState();
beforeEach(() => useRoute.setState({ points: [], past: [], legs: [] }));

it("moves a new point onto its trail, whatever is tapped meanwhile", () => {
  const first = route().add([1, 1])!;
  const second = route().add([2, 2])!;
  route().settle(second, [2.1, 2]);
  route().settle(first, [1.1, 1]);
  expect(route().points.map(({ position }) => position)).toEqual([
    [1.1, 1],
    [2.1, 2],
  ]);
  expect(route().points.some(({ isSettling }) => isSettling)).toBe(false);
});

it("takes a point away again when no trail is near", () => {
  const lost = route().add([1, 1])!;
  route().settle(lost, null);
  expect(route().points).toEqual([]);
});

it("undoes to where the point was on its trail", () => {
  const first = route().add([1, 1])!;
  route().settle(first, [1.1, 1]);
  const second = route().add([2, 2])!;
  route().settle(second, [2.1, 2]);
  route().undo();
  expect(route().points.map(({ position }) => position)).toEqual([[1.1, 1]]);
});

it("joins the legs without repeating where they meet", () => {
  const leg = (line: [number, number][]) => ({ parts: [{ line, onTrail: true }], problem: null });
  const line = joinLegs([leg([[0, 0], [1, 0]]), leg([[1, 0], [2, 0]])]); // prettier-ignore
  expect(line).toEqual([
    [0, 0],
    [1, 0],
    [2, 0],
  ]);
});
