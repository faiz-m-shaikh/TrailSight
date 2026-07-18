/** Time shown on the map. One clock drives the map, the timeline and the sun on the globe. */

import { HOUR_MS } from "@/core/weather";

export interface TimeRange {
  start: number;
  end: number;
}

export interface ClockState {
  time: number;
  /** True while the shown time is the present and keeps up with it. */
  live: boolean;
  playing: boolean;
  /** Playing, but held until the next step has loaded. */
  waiting: boolean;
  range: TimeRange;
}

/** Slower through the last hours, where each radar image matters, than through the forecast. */
const PAST_HOURS_PER_SECOND = 1.2;
const FUTURE_HOURS_PER_SECOND = 3;
/** A background tab must not make the clock leap when it comes back. */
const MAX_STEP_MS = 100;

export class Clock {
  private state: ClockState;
  private listeners = new Set<() => void>();
  private isReady: (time: number) => boolean = () => true;

  constructor(now: number, range: TimeRange) {
    this.state = { time: now, live: true, playing: false, waiting: false, range };
  }

  /** The map says whether everything needed to draw a moment has loaded. Null when it is gone. */
  waitFor(isReady: ((time: number) => boolean) | null): void {
    this.isReady = isReady ?? (() => true);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = () => this.state;

  setRange(range: TimeRange): void {
    const time = Math.min(Math.max(this.state.time, range.start), range.end);
    this.update({ range, time });
  }

  /** Follow the present, unless another moment was chosen. */
  setNow(now: number): void {
    if (this.state.live && !this.state.playing) this.update({ time: now });
  }

  seek(time: number): void {
    const { start, end } = this.state.range;
    const clamped = Math.min(Math.max(time, start), end);
    this.update({ time: clamped, live: false, playing: false, waiting: false });
  }

  goLive(now: number): void {
    this.update({ time: now, live: true, playing: false, waiting: false });
  }

  /** Plays on from the shown time. From the end it starts over at the present. */
  play(now: number): void {
    const atEnd = this.state.time >= this.state.range.end - HOUR_MS / 2;
    this.update({ time: atEnd ? now : this.state.time, live: false, playing: true });
  }

  pause(): void {
    this.update({ playing: false, waiting: false });
  }

  /** Advance by the real time since the last animation frame. */
  tick(elapsedMs: number, now: number): void {
    const { playing, time, range } = this.state;
    if (!playing) return;
    const speed = time < now ? PAST_HOURS_PER_SECOND : FUTURE_HOURS_PER_SECOND;
    const next = time + (Math.min(elapsedMs, MAX_STEP_MS) / 1000) * speed * HOUR_MS;
    if (!this.isReady(Math.min(next, range.end))) {
      if (!this.state.waiting) this.update({ waiting: true });
      return;
    }
    if (next >= range.end) this.update({ time: range.end, playing: false, waiting: false });
    else this.update({ time: next, waiting: false });
  }

  private update(change: Partial<ClockState>): void {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }
}
