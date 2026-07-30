/** Where the camera is: at eye height on the trail, or behind a drone that flies along it. */

import type { Position } from "@/core/geo";
import type { Frame } from "./ground";
import { smoothAt, type Walker } from "./walker";

export type Mode = "walk" | "fly";

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Rotation of a camera that looks along -z, in radians. */
  yaw: number;
  pitch: number;
}

const EYE_M = 1.75;
const MAX_PITCH = 1.5;
/** How far ahead someone on foot looks, to where the trail goes next. */
const LOOK_AHEAD_M = 17;
const DRONE_M = 250;
const DRONE_TILT = 0.46;
/** A drone smooths out bends that a hiker has to walk. */
const DRONE_SMOOTH_M = 90;
const CLEARANCE_M = 28;
/** After looking around on the move, the view returns to the trail. */
const RETURN_AFTER_S = 2.2;
const CHANGE_S = 1.7;

type HeightAt = (position: Position) => number | null;

export class Viewpoint {
  mode: Mode = "walk";
  pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: -0.06 };
  /** Rotation added by dragging, on top of where the way ahead points. */
  private turned = { yaw: 0, pitch: 0, idle: 0 };
  private wanted: { yaw: number; pitch: number } | null = null;
  private way = { yaw: 0, pitch: -0.06 };
  private eye: number | null = null;
  private drone = { yaw: 0, height: 0, lift: 0, away: 1, isSet: false };
  private change: { from: Pose; passed: number } | null = null;

  constructor(
    private frame: Frame,
    private walker: Walker,
    private heightAt: HeightAt,
  ) {}

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.settle();
    this.change = { from: { ...this.pose }, passed: 0 };
    this.mode = mode;
    if (mode === "fly") this.drone = { ...this.drone, yaw: this.pose.yaw, isSet: false };
    else this.way = { yaw: this.drone.yaw, pitch: -0.06 };
  }

  drag(yaw: number, pitch: number): void {
    this.wanted = null;
    this.turned.idle = 0;
    this.turned.yaw += yaw;
    this.turned.pitch = clamp(this.turned.pitch + pitch, -MAX_PITCH, MAX_PITCH);
  }

  /** Turns smoothly to a direction, for example to a planet. */
  face(yaw: number, pitch: number): void {
    this.settle();
    this.wanted = { yaw, pitch: clamp(pitch, -MAX_PITCH, MAX_PITCH) };
  }

  /** Points at once in a direction, before anything has been shown. */
  start(yaw: number, pitch = -0.06): void {
    this.way = { yaw, pitch };
  }

  zoomDrone(factor: number): void {
    this.drone.away = clamp(this.drone.away * factor, 0.35, 3.2);
  }

  update(seconds: number): Pose {
    const next = this.mode === "walk" ? this.onFoot(seconds) : this.inTheAir(seconds);
    if (this.change) {
      this.change.passed += seconds / CHANGE_S;
      const t = Math.min(this.change.passed, 1);
      const eased = t * t * (3 - 2 * t);
      const { from } = this.change;
      this.pose = {
        x: mix(from.x, next.x, eased),
        // Rises first and moves second, so the way up never leads through a slope.
        y: mix(from.y, next.y, eased) + Math.sin(Math.PI * eased) * 18,
        z: mix(from.z, next.z, eased),
        yaw: turnBy(from.yaw, next.yaw, eased),
        pitch: mix(from.pitch, next.pitch, eased),
      };
      if (t === 1) this.change = null;
    } else this.pose = next;
    return this.pose;
  }

  private onFoot(seconds: number): Pose {
    const { walker, frame } = this;
    const { x, z } = frame.toLocal(walker.position);
    const ground = this.heightAt(walker.position) ?? (this.eye ?? EYE_M) - EYE_M;
    this.eye = this.eye === null ? ground + EYE_M : ease(this.eye, ground + EYE_M, seconds * 7);

    if (walker.isMoving) {
      const ahead = walker.placeAhead(LOOK_AHEAD_M);
      const spot = frame.toLocal(ahead);
      const flat = Math.hypot(spot.x - x, spot.z - z);
      if (flat > 1.5) {
        const rise = (this.heightAt(ahead) ?? ground) + EYE_M * 0.72 - this.eye;
        const yaw = Math.atan2(x - spot.x, z - spot.z);
        this.way.yaw = turnBy(this.way.yaw, yaw, seconds * 2.4);
        const pitch = clamp(Math.atan2(rise, Math.max(flat, 8)), -0.55, 0.4);
        this.way.pitch = ease(this.way.pitch, pitch, seconds * 1.8);
      }
      this.comeBack(seconds);
    } else if (this.wanted) {
      this.way.yaw = turnBy(this.way.yaw, this.wanted.yaw, seconds * 4);
      this.way.pitch = ease(this.way.pitch, this.wanted.pitch, seconds * 4);
    }
    return {
      x,
      z,
      y: Math.max(this.eye, ground + 1.1),
      yaw: this.way.yaw + this.turned.yaw,
      pitch: clamp(this.way.pitch + this.turned.pitch, -MAX_PITCH, MAX_PITCH),
    };
  }

  private inTheAir(seconds: number): Pose {
    const { walker, frame, drone } = this;
    const hasTrail = walker.trail.length > 1;
    const spot = hasTrail
      ? smoothAt(walker.trail, walker.along, DRONE_SMOOTH_M * 0.5)
      : walker.position;
    const focus = frame.toLocal(spot);
    if (hasTrail) {
      const from = frame.toLocal(smoothAt(walker.trail, walker.along - 70, DRONE_SMOOTH_M));
      const to = frame.toLocal(smoothAt(walker.trail, walker.along + 190, DRONE_SMOOTH_M));
      if (Math.hypot(to.x - from.x, to.z - from.z) > 20) {
        const yaw = Math.atan2(from.x - to.x, from.z - to.z);
        drone.yaw = drone.isSet ? turnBy(drone.yaw, yaw, seconds * 0.75) : yaw;
      }
    }
    const ground = this.heightAt(walker.position) ?? drone.height;
    drone.height = drone.isSet ? ease(drone.height, ground, seconds * 1.4) : ground;
    if (walker.isMoving) this.comeBack(seconds);

    const away = DRONE_M * drone.away;
    const yaw = drone.yaw + this.turned.yaw;
    const tilt = clamp(DRONE_TILT - this.turned.pitch, 0.06, 1.45);
    const back = Math.cos(tilt) * away;
    const camera = {
      x: focus.x + Math.sin(yaw) * back,
      y: drone.height + Math.sin(tilt) * away,
      z: focus.z + Math.cos(yaw) * back,
    };
    // Climbs over ridges that would stand between the drone and the trail.
    let lift = 0;
    for (let step = 1; step <= 10; step++) {
      const share = step / 10;
      const place = frame.toPosition(mix(focus.x, camera.x, share), mix(focus.z, camera.z, share));
      const below = this.heightAt(place);
      if (below === null) continue;
      const line = mix(drone.height, camera.y, share);
      lift = Math.max(lift, (below + CLEARANCE_M * share - line) / share);
    }
    drone.lift = drone.isSet
      ? ease(drone.lift, lift, seconds * (lift > drone.lift ? 2.6 : 0.7))
      : lift;
    drone.isSet = true;
    const y = camera.y + drone.lift;
    return {
      x: camera.x,
      y,
      z: camera.z,
      yaw,
      pitch: Math.atan2(drone.height + away * 0.06 - y, back),
    };
  }

  private comeBack(seconds: number): void {
    this.turned.idle += seconds;
    if (this.turned.idle < RETURN_AFTER_S) return;
    this.turned.yaw = ease(wrap(this.turned.yaw), 0, seconds * 1.4);
    this.turned.pitch = ease(this.turned.pitch, 0, seconds * 1.4);
  }

  /** Keeps looking where it looks now, from which new turns start. */
  settle(): void {
    if (this.mode === "walk") {
      this.way = { yaw: this.pose.yaw, pitch: this.pose.pitch };
    }
    this.wanted = null;
    this.turned = { yaw: 0, pitch: 0, idle: 0 };
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
const mix = (from: number, to: number, share: number) => from + (to - from) * share;
const ease = (from: number, to: number, share: number) => mix(from, to, Math.min(share, 1));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const turnBy = (from: number, to: number, share: number) =>
  from + wrap(to - from) * Math.min(share, 1);
