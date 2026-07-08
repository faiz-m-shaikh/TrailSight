/** Piecewise-linear lookup. Points are sorted by input, and inputs outside take the end value. */
export function interpolate(value: number, points: readonly (readonly [number, number])[]): number {
  if (value <= points[0][0]) return points[0][1];
  const upper = points.findIndex(([input]) => input > value);
  if (upper === -1) return points[points.length - 1][1];
  const [[x0, y0], [x1, y1]] = [points[upper - 1], points[upper]];
  return y0 + ((y1 - y0) * (value - x0)) / (x1 - x0);
}
