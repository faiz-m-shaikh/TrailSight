/**
 * The paths of an area as a network: where they meet, and the shortest way along them.
 *
 * Map tiles cut paths at tile borders and leave out points on straight stretches, so ends that
 * almost touch another path are joined to it.
 */

import {
  METERS_PER_DEGREE, type Line, type Position,
} from "./geo.ts"; // prettier-ignore

export type PathKind = "trail" | "road";

export interface PathPiece {
  line: Line;
  kind: PathKind;
}

/** A place on the network, on the stretch between two of its points. */
export interface Spot {
  position: Position;
  /** Metres from the position that was asked for. */
  distance: number;
  from: number;
  to: number;
  kind: PathKind;
}

interface Link {
  to: number;
  length: number;
  kind: PathKind;
}

const JOIN_M = 1.6;
const CELL_M = 40;
/** Wider gaps between paths are no longer a missing piece but open country. */
const LONGEST_GAP_M = 700;
const GAP_COST = 8;
/** Walking a road is fine, but a trail that is a little longer is nicer. */
const COST: Record<PathKind, number> = { trail: 1, road: 1.35 };

export class PathNetwork {
  private xs: number[] = [];
  private ys: number[] = [];
  private links: Link[][] = [];
  private nodeCells = new Map<string, number[]>();
  private stretchCells = new Map<string, [from: number, to: number, kind: PathKind][]>();
  private origin: Position;
  private perLongitude: number;

  constructor(readonly pieces: PathPiece[]) {
    this.origin = pieces[0]?.line[0] ?? [0, 0];
    this.perLongitude = METERS_PER_DEGREE * Math.cos((this.origin[1] * Math.PI) / 180);
    const stretches: [from: number, to: number, kind: PathKind][] = [];
    for (const { line, kind } of pieces) {
      const nodes = line.map((position) => this.addNode(...this.toLocal(position)));
      for (let i = 1; i < nodes.length; i++) {
        if (nodes[i] !== nodes[i - 1]) stretches.push([nodes[i - 1], nodes[i], kind]);
      }
    }
    for (const [from, to, kind] of stretches) {
      const chain = [from, ...this.nodesOn(from, to), to];
      for (let i = 1; i < chain.length; i++) this.link(chain[i - 1], chain[i], kind);
    }
  }

  get isEmpty(): boolean {
    return this.links.length === 0;
  }

  /** The nearest place on a path, or null when none is within reach. */
  snap(position: Position, reach: number, only?: PathKind): Spot | null {
    const [x, y] = this.toLocal(position);
    let best: Spot | null = null;
    const cells = Math.ceil(reach / CELL_M);
    const [column, row] = [Math.floor(x / CELL_M), Math.floor(y / CELL_M)];
    for (let dx = -cells; dx <= cells; dx++) {
      for (let dy = -cells; dy <= cells; dy++) {
        for (const [from, to, kind] of this.stretchCells.get(`${column + dx},${row + dy}`) ?? []) {
          if (only && kind !== only) continue;
          const { t, gap } = this.project(x, y, from, to);
          if (gap > reach || (best && gap >= best.distance)) continue;
          const at: Position = this.toPosition(
            this.xs[from] + (this.xs[to] - this.xs[from]) * t,
            this.ys[from] + (this.ys[to] - this.ys[from]) * t,
          );
          best = { position: at, distance: gap, from, to, kind };
        }
      }
    }
    return best;
  }

  /** The shortest way between two places along the paths. Null when they are not connected. */
  route(start: Spot, end: Spot): Line | null {
    const [sx, sy] = this.toLocal(start.position);
    const [ex, ey] = this.toLocal(end.position);
    const isSameStretch =
      (start.from === end.from && start.to === end.to) ||
      (start.from === end.to && start.to === end.from);
    const direct = isSameStretch ? Math.hypot(ex - sx, ey - sy) * COST[start.kind] : Infinity;

    const toEnd = (node: number) => Math.hypot(this.xs[node] - ex, this.ys[node] - ey);
    const cost = new Map<number, number>();
    const previous = new Map<number, number>();
    const open = new Heap();
    for (const node of [start.from, start.to]) {
      const first = Math.hypot(this.xs[node] - sx, this.ys[node] - sy) * COST[start.kind];
      cost.set(node, first);
      open.push(node, first + toEnd(node));
    }
    let arrival = direct;
    let last = -1;
    const done = new Set<number>();
    for (let next = open.pop(); next && next.priority < arrival; next = open.pop()) {
      const { node } = next;
      if (done.has(node)) continue;
      done.add(node);
      const soFar = cost.get(node)!;
      if (node === end.from || node === end.to) {
        const total = soFar + toEnd(node) * COST[end.kind];
        if (total < arrival) [arrival, last] = [total, node];
      }
      for (const { to, length, kind } of this.links[node]) {
        const total = soFar + length * COST[kind];
        if (total >= (cost.get(to) ?? Infinity)) continue;
        cost.set(to, total);
        previous.set(to, node);
        open.push(to, total + toEnd(to));
      }
    }
    if (last === -1) return isSameStretch ? [start.position, end.position] : null;
    const middle: Line = [];
    for (let node: number | undefined = last; node !== undefined; node = previous.get(node)) {
      middle.push(this.positionOf(node));
    }
    return [start.position, ...middle.reverse(), end.position];
  }

  /**
   * For places whose paths do not connect: along the first ones to where they come closest to the
   * others, across, and on. Null when the two are far apart everywhere.
   */
  crossing(start: Spot, end: Spot): [before: Line, gap: Line, after: Line] | null {
    const [near, far] = [this.reachable(start), this.reachable(end)];
    const cells = new Map<string, number[]>();
    const cell = (value: number) => Math.floor(value / LONGEST_GAP_M);
    for (const node of far) append(cells, `${cell(this.xs[node])},${cell(this.ys[node])}`, node);
    let best: { from: number; to: number; cost: number } | null = null;
    const [ex, ey] = this.toLocal(end.position);
    const [sx, sy] = this.toLocal(start.position);
    for (const from of near) {
      const [x, y] = [this.xs[from], this.ys[from]];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const to of cells.get(`${cell(x) + dx},${cell(y) + dy}`) ?? []) {
            const gap = Math.hypot(this.xs[to] - x, this.ys[to] - y);
            if (gap > LONGEST_GAP_M) continue;
            // Mostly the shortest gap, but not one that lies far out of the way.
            const detour =
              Math.hypot(x - sx, y - sy) + Math.hypot(this.xs[to] - ex, this.ys[to] - ey);
            const cost = gap * GAP_COST + detour;
            if (!best || cost < best.cost) best = { from, to, cost };
          }
        }
      }
    }
    if (!best) return null;
    const spotAt = (node: number): Spot => ({
      position: this.positionOf(node), distance: 0, from: node, to: this.links[node][0].to, kind: "trail",
    }); // prettier-ignore
    const [from, to] = [spotAt(best.from), spotAt(best.to)];
    return [
      this.route(start, from) ?? [start.position, from.position],
      [from.position, to.position],
      this.route(to, end) ?? [to.position, end.position],
    ];
  }

  /** Every node that paths lead to from a place. */
  private reachable(start: Spot): Set<number> {
    const found = new Set([start.from]);
    for (const node of found) for (const { to } of this.links[node]) found.add(to);
    return found;
  }

  /** Every way someone can walk on from a place, up to `reach` metres or the next junction. */
  waysFrom(spot: Spot, reach: number): Line[] {
    const [x, y] = this.toLocal(spot.position);
    const isAt = (node: number) => Math.hypot(this.xs[node] - x, this.ys[node] - y) < JOIN_M;
    const at = [spot.from, spot.to].find(isAt);
    const starts: [previous: number, next: number][] =
      at === undefined
        ? [
            [spot.to, spot.from],
            [spot.from, spot.to],
          ]
        : this.links[at].map(({ to }) => [at, to]);
    return starts.map(([previous, next]) => this.walk(spot.position, previous, next, reach));
  }

  private walk(start: Position, previous: number, next: number, reach: number): Line {
    const line: Line = [start];
    let [x, y] = this.toLocal(start);
    let left = reach;
    for (;;) {
      const [nx, ny] = [this.xs[next], this.ys[next]];
      const length = Math.hypot(nx - x, ny - y);
      if (length >= left) {
        const t = left / length;
        line.push(this.toPosition(x + (nx - x) * t, y + (ny - y) * t));
        return line;
      }
      line.push(this.positionOf(next));
      left -= length;
      const onward = this.links[next].filter(({ to }) => to !== previous);
      if (onward.length !== 1) return line;
      [previous, next, x, y] = [next, onward[0].to, nx, ny];
    }
  }

  private addNode(x: number, y: number): number {
    const near = this.nodesNear(x, y).find(
      (node) => Math.hypot(this.xs[node] - x, this.ys[node] - y) < JOIN_M,
    );
    if (near !== undefined) return near;
    const node = this.xs.length;
    this.xs.push(x);
    this.ys.push(y);
    this.links.push([]);
    append(this.nodeCells, cellKey(x, y), node);
    return node;
  }

  private nodesNear(x: number, y: number): number[] {
    const found: number[] = [];
    for (const dx of [-JOIN_M, JOIN_M]) {
      for (const dy of [-JOIN_M, JOIN_M]) {
        found.push(...(this.nodeCells.get(cellKey(x + dx, y + dy)) ?? []));
      }
    }
    return found;
  }

  /** Points of other paths that lie on this straight stretch, in order. */
  private nodesOn(from: number, to: number): number[] {
    const found = new Map<number, number>();
    for (const key of this.cellsAlong(from, to)) {
      for (const node of this.nodeCells.get(key) ?? []) {
        if (node === from || node === to) continue;
        const { t, gap } = this.project(this.xs[node], this.ys[node], from, to);
        if (gap < JOIN_M && t > 0 && t < 1) found.set(node, t);
      }
    }
    return [...found].sort(([, a], [, b]) => a - b).map(([node]) => node);
  }

  private link(from: number, to: number, kind: PathKind): void {
    if (from === to || this.links[from].some((link) => link.to === to)) return;
    const length = Math.hypot(this.xs[to] - this.xs[from], this.ys[to] - this.ys[from]);
    this.links[from].push({ to, length, kind });
    this.links[to].push({ to: from, length, kind });
    for (const key of this.cellsAlong(from, to)) append(this.stretchCells, key, [from, to, kind]);
  }

  private cellsAlong(from: number, to: number): Set<string> {
    const [x0, y0, x1, y1] = [this.xs[from], this.ys[from], this.xs[to], this.ys[to]];
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CELL_M / 2));
    const keys = new Set<string>();
    for (let step = 0; step <= Math.max(steps, 1); step++) {
      const t = step / Math.max(steps, 1);
      const [x, y] = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      for (const offset of [-JOIN_M, JOIN_M]) {
        keys.add(cellKey(x + offset, y));
        keys.add(cellKey(x, y + offset));
      }
    }
    return keys;
  }

  private project(x: number, y: number, from: number, to: number): { t: number; gap: number } {
    const [ax, ay] = [this.xs[from], this.ys[from]];
    const [dx, dy] = [this.xs[to] - ax, this.ys[to] - ay];
    const t = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0), 1);
    return { t, gap: Math.hypot(ax + dx * t - x, ay + dy * t - y) };
  }

  private toLocal([longitude, latitude]: Position): [x: number, y: number] {
    return [
      (longitude - this.origin[0]) * this.perLongitude,
      (latitude - this.origin[1]) * METERS_PER_DEGREE,
    ];
  }

  private toPosition(x: number, y: number): Position {
    return [this.origin[0] + x / this.perLongitude, this.origin[1] + y / METERS_PER_DEGREE];
  }

  private positionOf(node: number): Position {
    return this.toPosition(this.xs[node], this.ys[node]);
  }
}

const cellKey = (x: number, y: number) => `${Math.floor(x / CELL_M)},${Math.floor(y / CELL_M)}`;

function append<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** A binary heap that hands out the entry with the lowest priority first. */
class Heap {
  private entries: { node: number; priority: number }[] = [];

  push(node: number, priority: number): void {
    const { entries } = this;
    let index = entries.length;
    entries.push({ node, priority });
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (entries[parent].priority <= priority) break;
      entries[index] = entries[parent];
      index = parent;
    }
    entries[index] = { node, priority };
  }

  pop(): { node: number; priority: number } | undefined {
    const { entries } = this;
    const top = entries[0];
    const last = entries.pop();
    if (!last || entries.length === 0) return top;
    let index = 0;
    for (;;) {
      let child = index * 2 + 1;
      if (child >= entries.length) break;
      if (child + 1 < entries.length && entries[child + 1].priority < entries[child].priority) {
        child += 1;
      }
      if (entries[child].priority >= last.priority) break;
      entries[index] = entries[child];
      index = child;
    }
    entries[index] = last;
    return top;
  }
}
