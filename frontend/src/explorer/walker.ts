/** Moves the visitor along mapped paths only: from click to click, or along a whole trail. */

import { distance, lineLength, resample, type Line, type Position } from "@/core/geo";
import { PathNetwork, type Spot } from "@/core/network";
import { fetchNetwork, tilesFor } from "@/data/paths";

/** How far one press of an arrow goes, unless a junction comes first. */
const STEP_M = 40;
const CLICK_REACH_M = 60;
const SNAP_REACH_M = 60;
/** The network is loaded this far around, and again when its edge comes near. */
const NETWORK_MARGIN_TILES = 0.9;
const RELOAD_AFTER_M = 900;
const TRAIL_SAMPLE_M = 5;
/** Mapped lines have corners that nobody walks. */
const CORNER_M = 4;
const MAX_SAMPLES = 12_000;

interface Journey {
  points: { along: number; position: Position }[];
  length: number;
  along: number;
  duration: number;
  started: number;
}

export class Walker {
  position: Position;
  /** Metres walked along the trail that was opened, if there is one. */
  along = 0;
  following = false;
  readonly trail: { along: number; position: Position }[];
  network: PathNetwork | null = null;
  private spot: Spot | null = null;
  private journey: Journey | null = null;
  private loadedAt: Position | null = null;
  onNetwork: () => void = () => {};

  constructor(
    start: Position,
    private route: Line | null,
  ) {
    this.position = start;
    const count = route ? Math.ceil(lineLength(route) / TRAIL_SAMPLE_M) + 1 : 0;
    this.trail = route && count > 1 ? resample(route, Math.min(count, MAX_SAMPLES)) : [];
  }

  get trailLength(): number {
    return this.trail.at(-1)?.along ?? 0;
  }

  get isMoving(): boolean {
    return this.journey !== null || this.following;
  }

  /** Where someone can go from here, as lines that start at their feet. */
  ways(): Line[] {
    if (!this.network || !this.spot || this.isMoving) return [];
    return this.network.waysFrom(this.spot, STEP_M).filter((way) => lineLength(way) > 1);
  }

  /** The place on a path closest to a clicked spot, if there is one near it. */
  nearest(position: Position): Spot | null {
    return this.network?.snap(position, CLICK_REACH_M, "trail") ?? null;
  }

  walkTo(target: Spot): boolean {
    const way = this.spot && this.network?.route(this.spot, target);
    if (!way) return false;
    this.walk(way);
    return true;
  }

  walk(way: Line): void {
    const length = lineLength(way);
    if (length < 0.5) return;
    this.following = false;
    this.journey = {
      points: resample(way, Math.max(2, Math.ceil(length / 2))),
      length,
      along: 0,
      // Long ways go faster, so nobody waits more than a few seconds.
      duration: Math.min(0.7 + length / 45, 2.2 + Math.sqrt(length) / 12),
      started: performance.now(),
    };
  }

  /** Starts walking the opened trail, from its beginning when it was already finished. */
  follow(): void {
    if (this.along >= this.trailLength - 1) this.goTo(0);
    this.journey = null;
    this.following = true;
  }

  goTo(along: number): void {
    if (this.trail.length === 0) return;
    this.journey = null;
    this.along = Math.min(Math.max(along, 0), this.trailLength);
    this.position = smoothAt(this.trail, this.along, CORNER_M);
    this.settle();
  }

  /** Moves on by the time since the last frame. */
  advance(seconds: number, speed: number): void {
    if (this.following && this.trail.length > 0) {
      this.along = Math.min(this.along + speed * seconds, this.trailLength);
      this.position = smoothAt(this.trail, this.along, CORNER_M);
      if (this.along >= this.trailLength) this.stop();
      return;
    }
    const { journey } = this;
    if (!journey) return;
    const t = Math.min((performance.now() - journey.started) / 1000 / journey.duration, 1);
    journey.along = t * t * (3 - 2 * t) * journey.length;
    this.position = at(journey.points, journey.along);
    if (t === 1) {
      this.journey = null;
      this.settle();
      this.along = this.nearestAlong();
    }
  }

  /** Where the way leads some metres from here. */
  placeAhead(meters: number): Position {
    const { journey } = this;
    return journey
      ? at(journey.points, Math.min(journey.along + meters, journey.length))
      : smoothAt(this.trail, this.along + meters, CORNER_M);
  }

  stop(): void {
    this.following = false;
    this.journey = null;
    this.settle();
  }

  /** Loads paths around the visitor when they come near the edge of what is known. */
  async loadAround(): Promise<void> {
    if (this.loadedAt && distance(this.loadedAt, this.position) < RELOAD_AFTER_M) return;
    this.loadedAt = this.position;
    const nearby = await fetchNetwork(tilesFor([this.position], NETWORK_MARGIN_TILES)).catch(
      () => null,
    );
    const pieces = nearby?.pieces ?? [];
    // An imported route may lie where no path is mapped, so it always counts as one.
    const own = this.route ? [{ line: this.route, kind: "trail" as const }] : [];
    this.network = new PathNetwork([...pieces, ...own]);
    this.settle();
    this.onNetwork();
  }

  private settle(): void {
    this.spot = this.network?.snap(this.position, SNAP_REACH_M, "trail") ?? null;
  }

  /** Where on the opened trail someone ended up after walking other paths. */
  private nearestAlong(): number {
    let [closest, along] = [Infinity, this.along];
    for (const point of this.trail) {
      const gap = distance(point.position, this.position);
      if (gap < closest) [closest, along] = [gap, point.along];
    }
    return along;
  }
}

/** A place on an evenly sampled line, averaged over the stretch around it. */
export function smoothAt(points: Walker["trail"], along: number, reach: number): Position {
  const steps = Math.max(2, Math.min(Math.ceil(reach / TRAIL_SAMPLE_M) * 2, 24));
  let [x, y] = [0, 0];
  for (let i = 0; i <= steps; i++) {
    const [longitude, latitude] = at(points, along + (i / steps - 0.5) * 2 * reach);
    x += longitude / (steps + 1);
    y += latitude / (steps + 1);
  }
  return [x, y];
}

function at(points: Walker["trail"], along: number): Position {
  const last = points.length - 1;
  const index = Math.min(Math.max((along / (points[last].along || 1)) * last, 0), last);
  const [a, b] = [points[Math.floor(index)].position, points[Math.ceil(index)].position];
  const t = index - Math.floor(index);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
