/** What a trail is, and how one is assembled from OpenStreetMap ways. */

import { distance, lineLength, nearestOnLine, type Line, type Position } from "./geo.ts";

export type Difficulty = "easy" | "moderate" | "hard" | "expert";

export interface TrailFacts {
  difficulty: Difficulty | null;
  surface: string | null;
  dogs: string | null;
  bikes: string | null;
  fee: string | null;
  access: string | null;
  website: string | null;
  operator: string | null;
}

/** A photo with what its licence asks to be shown. */
export interface Picture {
  title: string;
  thumbnail: string;
  page: string;
  author: string;
  licence: string;
  licenceUrl: string | null;
}

/** What has to be booked or carried to be let in, and who says so. */
export interface Permit {
  title: string;
  text: string;
  from: string;
}

/** A place on a route that someone gave a name. */
export interface NamedPoint {
  name: string;
  position: Position;
}

export interface Trail {
  /** OpenStreetMap element: "r" for a route relation, "w" for the trail's lowest way id. */
  id: string;
  name: string;
  /** Continuous sections, longest first. */
  lines: Line[];
  length: number;
  facts: TrailFacts;
  /** Only the stretch of a long-distance trail that lies around the place. */
  isPart?: boolean;
  /** For a route of one's own: the named trails it runs along, in walking order. */
  follows?: string[];
  /** Stretches of it, from point to point, where no path is mapped. */
  gaps?: Line[];
  /** Places on it that were named by hand, or in the file it came from. */
  points?: NamedPoint[];
  /** For well-known hikes, whose shape and official distance have been looked up. */
  known?: {
    shape: Shape;
    area: string;
    photo: string;
    miles?: number;
    source?: string;
    hours?: number;
    picture?: Picture;
    permit?: Permit;
    /** What this hike calls for that others do not, each with the reason. */
    gear?: [item: string, why: string][];
  };
}

/** Drawn and imported routes, which are walked exactly as they are. */
export const isOwnRoute = ({ id }: Pick<Trail, "id">) => id.startsWith("gpx");
/** The same goes for well-known hikes, which are complete from the trailhead to the goal. */
export const isWholeHike = (trail: Pick<Trail, "id" | "known">) =>
  isOwnRoute(trail) || trail.known !== undefined;

/** Once around, there and back, or from one end to the other. */
export type Shape = "loop" | "return" | "oneway";
export const SHAPE_WORDS: Record<Shape, string> = {
  loop: "loop",
  return: "there and back",
  oneway: "one way",
};

export const shapeOf = (trail: Pick<Trail, "id" | "known">, route: Line): Shape =>
  trail.known?.shape ?? (isLoop(route) ? "loop" : isOwnRoute(trail) ? "oneway" : "return");

export interface NamedWay {
  id: number;
  name: string;
  line: Line;
  tags: Record<string, string>;
}

const DIFFICULTIES: Difficulty[] = ["easy", "moderate", "hard", "expert"];

/** OSM's sac_scale, reduced to four steps. */
const SAC_DIFFICULTY: Record<string, Difficulty> = {
  strolling: "easy",
  hiking: "easy",
  mountain_hiking: "moderate",
  demanding_mountain_hiking: "hard",
  alpine_hiking: "expert",
  demanding_alpine_hiking: "expert",
  difficult_alpine_hiking: "expert",
};

const LOOP_GAP_M = 150;
const MAX_PATH_STEPS = 20_000;

const nodeKey = ([longitude, latitude]: Position) =>
  `${longitude.toFixed(6)},${latitude.toFixed(6)}`;

export function assembleTrails(ways: NamedWay[]): Trail[] {
  const byName = new Map<string, NamedWay[]>();
  for (const way of ways) {
    if (way.line.length < 2) continue;
    byName.set(way.name, [...(byName.get(way.name) ?? []), way]);
  }
  return [...byName.values()].flatMap(connectedGroups).map(toTrail);
}

/** Ways that share a point, directly or through others in the group. */
function connectedGroups(ways: NamedWay[]): NamedWay[][] {
  let groups: { nodes: Set<string>; ways: NamedWay[] }[] = [];
  for (const way of ways) {
    const joined = { nodes: new Set(way.line.map(nodeKey)), ways: [way] };
    const separate: typeof groups = [];
    for (const group of groups) {
      if ([...joined.nodes].some((node) => group.nodes.has(node))) {
        group.nodes.forEach((node) => joined.nodes.add(node));
        joined.ways.push(...group.ways);
      } else {
        separate.push(group);
      }
    }
    groups = [...separate, joined];
  }
  return groups.map((group) => group.ways);
}

function toTrail(ways: NamedWay[]): Trail {
  return createTrail(
    `w${Math.min(...ways.map((way) => way.id))}`,
    ways[0].name,
    ways.map((way) => way.line),
    ways.map((way) => way.tags),
  );
}

export function createTrail(
  id: string,
  name: string,
  parts: Line[],
  tags: Record<string, string>[],
): Trail {
  // Joining can turn a line around, which must not happen to a route that is already whole.
  const lines = parts.length === 1 ? parts : mergeLines(parts);
  return {
    id,
    name,
    lines,
    length: lines.reduce((sum, line) => sum + lineLength(line), 0),
    facts: readFacts(tags),
  };
}

function readFacts(tags: Record<string, string>[]): TrailFacts {
  /** A value counts for the whole trail only if every tagged section agrees. */
  const agreed = (key: string) => {
    const values = new Set(tags.map((t) => t[key]).filter(Boolean));
    return values.size === 1 ? [...values][0] : null;
  };
  const rated = tags.map((t) => SAC_DIFFICULTY[t.sac_scale]).filter(Boolean);
  const hardest = Math.max(...rated.map((d) => DIFFICULTIES.indexOf(d)), -1);
  return {
    difficulty: DIFFICULTIES[hardest] ?? null,
    surface: agreed("surface"),
    dogs: agreed("dog"),
    bikes: agreed("bicycle"),
    fee: agreed("fee"),
    access: agreed("access"),
    website: agreed("website") ?? agreed("contact:website"),
    operator: agreed("operator"),
  };
}

/** Join lines that meet end to end where exactly two of them meet. Longest result first. */
export function mergeLines(parts: Line[]): Line[] {
  const pool = [...new Map(parts.map((line) => [lineKey(line), line])).values()];
  const degree = new Map<string, number>();
  for (const line of pool) {
    for (const end of [line[0], line[line.length - 1]]) {
      degree.set(nodeKey(end), (degree.get(nodeKey(end)) ?? 0) + 1);
    }
  }
  const merged: Line[] = [];
  while (pool.length > 0) {
    let line = pool.pop()!;
    for (let grew = true; grew;) {
      grew = false;
      for (const reversed of [false, true]) {
        if (reversed) line = [...line].reverse();
        const end = nodeKey(line[line.length - 1]);
        if (degree.get(end) !== 2) continue;
        const index = pool.findIndex(
          (other) => nodeKey(other[0]) === end || nodeKey(other[other.length - 1]) === end,
        );
        if (index === -1) continue;
        const [next] = pool.splice(index, 1);
        line = [...line, ...(nodeKey(next[0]) === end ? next : [...next].reverse()).slice(1)];
        grew = true;
      }
    }
    merged.push(line);
  }
  return merged.sort((a, b) => lineLength(b) - lineLength(a));
}

function lineKey(line: Line): string {
  const [start, end] = [nodeKey(line[0]), nodeKey(line[line.length - 1])];
  // The same way can be a member of a route twice, in either direction.
  return `${[start, end].sort().join("|")}|${line.length}`;
}

/**
 * The route a hiker would follow: the longest path through the trail's sections that uses no
 * section twice. Side branches are left out.
 */
export function mainRoute(trail: Pick<Trail, "lines">): Line {
  const edges = trail.lines.map((line) => ({
    line,
    length: lineLength(line),
    from: nodeKey(line[0]),
    to: nodeKey(line[line.length - 1]),
  }));
  const at = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    for (const node of new Set([edge.from, edge.to]))
      at.set(node, [...(at.get(node) ?? []), index]);
  });

  let best: { length: number; path: { index: number; forward: boolean }[] } = {
    length: 0,
    path: [],
  };
  let steps = 0;
  const used = new Set<number>();
  const path: { index: number; forward: boolean }[] = [];
  const explore = (node: string, length: number) => {
    if (length > best.length) best = { length, path: [...path] };
    // The search is exponential in branches, so very tangled networks stop at a good answer.
    if (++steps > MAX_PATH_STEPS) return;
    for (const index of at.get(node) ?? []) {
      if (used.has(index)) continue;
      const edge = edges[index];
      const forward = edge.from === node;
      used.add(index);
      path.push({ index, forward });
      explore(forward ? edge.to : edge.from, length + edge.length);
      path.pop();
      used.delete(index);
    }
  };
  for (const node of at.keys()) explore(node, 0);

  return best.path.reduce<Line>((route, { index, forward }) => {
    const line = forward ? edges[index].line : [...edges[index].line].reverse();
    return [...route, ...(route.length > 0 ? line.slice(1) : line)];
  }, []);
}

/** Shares of a way that must lie on a route for the route to follow it. */
const [ON_ROUTE_M, ON_ROUTE_SHARE] = [18, 0.7];
const SHORTEST_SHARED_M = 40;

/** What is known about a route of one's own, taken from the mapped paths it runs along. */
export function describeOwn(trail: Trail, ways: NamedWay[]): Trail {
  const route = mainRoute(trail);
  const shared = ways
    .map((way) => {
      const points = way.line.map((point) => nearestOnLine(point, route));
      const near = points.filter(({ distance: gap }) => gap < ON_ROUTE_M);
      const along = near.map((point) => point.along);
      const length = near.length > 1 ? Math.max(...along) - Math.min(...along) : 0;
      return { way, share: near.length / points.length, length, along: Math.min(...along) };
    })
    .filter(
      ({ share, length }) =>
        length > SHORTEST_SHARED_M && (share >= ON_ROUTE_SHARE || length > 300),
    )
    .sort((a, b) => a.along - b.along);
  const names = shared.flatMap(({ way }) => way.name || []);
  return {
    ...trail,
    facts: readFacts(shared.map(({ way }) => way.tags)),
    follows: [...new Set(names)],
  };
}

export function isLoop(route: Line): boolean {
  return (
    route.length > 3 &&
    distance(route[0], route[route.length - 1]) < LOOP_GAP_M &&
    lineLength(route) > 4 * LOOP_GAP_M
  );
}
