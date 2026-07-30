/** Moving marks on a canvas over the map: streaks along the wind, flakes where it snows. */

import type { Map as MapLibre } from "maplibre-gl";

import type { Channel, FieldFrames } from "./fieldFrames";

interface Particle {
  x: number;
  y: number;
  age: number;
}

/** Runs the animation. Subclasses decide how a particle moves and looks. */
export abstract class Particles<P extends Particle = Particle> {
  protected readonly context: CanvasRenderingContext2D;
  protected time = 0;
  protected particles: P[] = [];
  private visible = false;
  private frame = 0;
  private reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  protected abstract readonly perMegapixel: number;

  constructor(
    protected map: MapLibre,
    protected canvas: HTMLCanvasElement,
  ) {
    this.context = canvas.getContext("2d")!;
    // Marks belong to a place on the ground, so moving the map starts them afresh.
    map.on("move", this.reset);
    map.on("resize", this.reset);
  }

  setTime(time: number): void {
    this.time = time;
  }

  setVisible(visible: boolean): void {
    const next = visible && !this.reduceMotion.matches;
    if (next === this.visible) return;
    this.visible = next;
    if (next) {
      this.reset();
      this.frame = requestAnimationFrame(this.step);
    } else {
      cancelAnimationFrame(this.frame);
      this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  dispose(): void {
    this.setVisible(false);
    this.map.off("move", this.reset);
    this.map.off("resize", this.reset);
  }

  protected abstract create(x: number, y: number): P;
  protected abstract draw(): void;

  protected spawn(): P {
    return this.create(Math.random() * this.canvas.width, Math.random() * this.canvas.height);
  }

  protected isOutside({ x, y }: Particle): boolean {
    return x < 0 || y < 0 || x > this.canvas.width || y > this.canvas.height;
  }

  /** Turns a movement to the east and north into one on the screen. */
  protected toScreen(east: number, north: number): [x: number, y: number] {
    const bearing = (this.map.getBearing() * Math.PI) / 180;
    const [cos, sin] = [Math.cos(bearing), Math.sin(bearing)];
    return [east * cos - north * sin, -east * sin - north * cos];
  }

  private reset = (): void => {
    if (!this.visible) return;
    const { clientWidth: width, clientHeight: height } = this.map.getCanvas();
    this.canvas.width = width;
    this.canvas.height = height;
    const count = Math.round(((width * height) / 1e6) * this.perMegapixel);
    this.particles = Array.from({ length: count }, () => this.spawn());
  };

  private step = (): void => {
    this.frame = requestAnimationFrame(this.step);
    this.draw();
  };
}

const STREAK_FRAMES = 90;
/** Screen pixels per animation frame for each km/h of wind. */
const STREAK_PIXELS_PER_KMH = 0.045;
const STREAK_FADE = 0.93;

export class WindParticles extends Particles {
  protected readonly perMegapixel = 1100;

  constructor(
    map: MapLibre,
    canvas: HTMLCanvasElement,
    private wind: FieldFrames,
  ) {
    super(map, canvas);
  }

  protected create(x: number, y: number): Particle {
    return { x, y, age: Math.floor(Math.random() * STREAK_FRAMES) };
  }

  protected draw(): void {
    const windAt = windReader(this.wind, this.time);
    if (!windAt) return;
    const { context, canvas, map } = this;
    context.globalCompositeOperation = "destination-in";
    context.fillStyle = `rgba(0, 0, 0, ${STREAK_FADE})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-over";
    context.strokeStyle = "rgba(255, 255, 255, 0.85)";
    context.lineWidth = 1.1;
    context.beginPath();
    this.particles.forEach((particle, index) => {
      const { lng, lat } = map.unproject([particle.x, particle.y]);
      const [east, north] = windAt(lng, lat);
      const [dx, dy] = this.toScreen(east * STREAK_PIXELS_PER_KMH, north * STREAK_PIXELS_PER_KMH);
      const [x, y] = [particle.x + dx, particle.y + dy];
      if (particle.age > STREAK_FRAMES || this.isOutside({ x, y, age: 0 })) {
        this.particles[index] = { ...this.spawn(), age: 0 };
        return;
      }
      context.moveTo(particle.x, particle.y);
      context.lineTo(x, y);
      Object.assign(particle, { x, y, age: particle.age + 1 });
    });
    context.stroke();
  }
}

const FALL_PIXELS_PER_KMH = 0.012;
/** Lightest fall that shows, and the rate at which every mark does, in mm of water an hour. */
const [LIGHT, HEAVY] = [0.05, 1.5];
/** What falls on a mark changes slowly, so it is read again only now and then. */
const FRAMES_PER_READING = 12;

interface Mark extends Particle {
  size: number;
  /** Marks with a low threshold already show when little falls. */
  threshold: number;
  isShown: boolean;
  swing: number;
}

/** Marks that drift with the wind aloft and only show where the forecast has them fall. */
abstract class Falling extends Particles<Mark> {
  protected abstract readonly frames: number;
  /** How far a mark sinks in each frame, in pixels. */
  protected abstract readonly sink: number;
  protected abstract readonly isSnow: boolean;

  constructor(
    map: MapLibre,
    canvas: HTMLCanvasElement,
    private precipitation: FieldFrames,
    private steering: FieldFrames,
  ) {
    super(map, canvas);
  }

  protected abstract paint(mark: Mark, strength: number, drift: [x: number, y: number]): void;

  protected create(x: number, y: number): Mark {
    return {
      x,
      y,
      age: Math.floor(Math.random() * 120),
      size: Math.random() ** 2,
      threshold: Math.random(),
      isShown: false,
      swing: Math.random() * Math.PI * 2,
    };
  }

  protected draw(): void {
    const { context, canvas, map } = this;
    const windAt = windReader(this.steering, this.time);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!windAt) return;
    this.particles.forEach((mark, index) => {
      if (mark.age > this.frames || this.isOutside(mark)) {
        this.particles[index] = { ...this.spawn(), age: 0 };
        return;
      }
      const { lng, lat } = map.unproject([mark.x, mark.y]);
      if (mark.age % FRAMES_PER_READING === 0) {
        const [rate, asSnow] = this.precipitation.read(this.time, lng, lat) ?? [0, 0];
        const amount = asSnow > 0.5 === this.isSnow ? (rate - LIGHT) / (HEAVY - LIGHT) : 0;
        mark.isShown = amount > 0 && Math.sqrt(Math.min(amount, 1)) > mark.threshold;
      }
      const [east, north] = windAt(lng, lat);
      const drift = this.toScreen(east * FALL_PIXELS_PER_KMH, north * FALL_PIXELS_PER_KMH);
      mark.x += drift[0] + (this.isSnow ? Math.sin(mark.swing + mark.age * 0.05) * 0.22 : 0);
      mark.y += drift[1] + this.sink;
      mark.age += 1;
      if (mark.isShown) this.paint(mark, Math.sin((mark.age / this.frames) * Math.PI), drift);
    });
    context.globalAlpha = 1;
  }
}

export class Snowfall extends Falling {
  protected readonly perMegapixel = 1500;
  protected readonly frames = 170;
  protected readonly sink = 0.12;
  protected readonly isSnow = true;
  private flake = drawFlake();

  protected paint({ x, y, size }: Mark, strength: number): void {
    const width = 2.5 + size * 5;
    this.context.globalAlpha = strength * 0.95;
    this.context.drawImage(this.flake, x - width / 2, y - width / 2, width, width);
  }
}

const RAIN_COLOR = "#e8f7ff";

export class Rainfall extends Falling {
  protected readonly perMegapixel = 1300;
  protected readonly frames = 46;
  protected readonly sink = 0.85;
  protected readonly isSnow = false;

  protected paint({ x, y, size }: Mark, strength: number, [dx]: [number, number]): void {
    const { context } = this;
    const length = 5 + size * 7;
    context.globalAlpha = strength * 0.8;
    context.strokeStyle = RAIN_COLOR;
    context.lineWidth = 1.1;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x - dx * length, y - length);
    context.stroke();
  }
}

function drawFlake(): OffscreenCanvas {
  const flake = new OffscreenCanvas(16, 16);
  const context = flake.getContext("2d")!;
  const glow = context.createRadialGradient(8, 8, 1, 8, 8, 8);
  glow.addColorStop(0, "#ffffff");
  glow.addColorStop(0.45, "#ffffffd0");
  glow.addColorStop(1, "#ffffff00");
  context.fillStyle = glow;
  context.fillRect(0, 0, 16, 16);
  return flake;
}

interface WindGrid {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

const grids = new WeakMap<ImageBitmap, WindGrid>();

function readGrid(bitmap: ImageBitmap): WindGrid {
  const known = grids.get(bitmap);
  if (known) return known;
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const grid = { width, height, pixels: context.getImageData(0, 0, width, height).data };
  grids.set(bitmap, grid);
  return grid;
}

/** Wind to the east and north in km/h anywhere at one moment, or null while it loads. */
function windReader(
  field: FieldFrames,
  time: number,
): ((longitude: number, latitude: number) => [east: number, north: number]) | null {
  const moment = field.at(time);
  if (!moment) return null;
  const [from, to] = [readGrid(moment.from), readGrid(moment.to)];
  return (longitude, latitude) => {
    const [u0, v0] = sampleWind(from, field.channels, longitude, latitude);
    const [u1, v1] = sampleWind(to, field.channels, longitude, latitude);
    return [u0 + (u1 - u0) * moment.mix, v0 + (v1 - v0) * moment.mix];
  };
}

/** Eastward and northward wind in km/h at the nearest grid point. */
export function sampleWind(
  { width, height, pixels }: WindGrid,
  channels: readonly Channel[],
  longitude: number,
  latitude: number,
): [east: number, north: number] {
  const column = Math.round(((((longitude + 180) % 360) + 360) % 360) * (width / 360)) % width;
  const row = Math.min(Math.max(Math.round(((90 - latitude) / 180) * (height - 1)), 0), height - 1);
  const offset = (row * width + column) * 4;
  const decode = (stored: number, { low, high }: Channel) => (stored / 255) * (high - low) + low;
  return [decode(pixels[offset], channels[0]), decode(pixels[offset + 1], channels[1])];
}
