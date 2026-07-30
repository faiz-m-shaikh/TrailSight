/** Loads the published model fields and finds the two frames around any moment. */

import { z } from "zod";

import { SourceError, getJson } from "@/data/http";
import { dataUrl } from "@/data/site";
import { HOUR_MS } from "@/core/weather";
import type { FieldId } from "./views";

const channelSchema = z.object({ low: z.number(), high: z.number(), power: z.number() });
const manifestSchema = z.object({
  version: z.literal(1),
  source: z.string(),
  cycle: z.string(),
  fields: z.array(
    z.object({
      id: z.string(),
      unit: z.string(),
      channels: z.array(channelSchema),
      frames: z.array(z.object({ time: z.string(), file: z.string() })).min(2),
    }),
  ),
});

export type Channel = z.infer<typeof channelSchema>;

const SOURCE = "The weather map";
/**
 * Where the weather map is published. Hosts that cannot rebuild it every few hours can point
 * this at a copy that is, such as the GitHub Pages site.
 */
const FOLDER = dataUrl("fields");
/** A decoded frame takes about 4 MB, so only the ones about to be drawn are kept. */
const MAX_DECODED = 6;
const FRAMES_AHEAD = 3;

export interface FieldMoment {
  from: ImageBitmap;
  to: ImageBitmap;
  /** 0 at `from`, 1 at `to`. */
  mix: number;
  hoursApart: number;
}

export async function loadFields(signal?: AbortSignal): Promise<Map<FieldId, FieldFrames>> {
  const manifest = await getJson(`${FOLDER}/manifest.json`, manifestSchema, {
    source: SOURCE,
    signal,
  });
  const last = manifest.fields[0].frames.at(-1)!;
  if (Date.parse(last.time) < Date.now()) {
    throw new SourceError(SOURCE, "has not been updated recently, so it is not shown.");
  }
  return new Map(
    manifest.fields.map((field) => [
      field.id as FieldId,
      new FieldFrames(
        field.frames.map(({ time, file }) => ({
          time: Date.parse(time),
          // The run time in the address stops a browser from mixing old and new model runs.
          url: `${FOLDER}/${file}?run=${Date.parse(manifest.cycle)}`,
        })),
        field.channels,
      ),
    ]),
  );
}

interface Frame {
  time: number;
  url: string;
}

export class FieldFrames {
  private files = new Map<number, Promise<Blob>>();
  private decoded = new Map<number, ImageBitmap>();
  private decoding = new Set<number>();
  private failed = false;
  onLoad: () => void = () => {};

  constructor(
    readonly frames: readonly Frame[],
    readonly channels: readonly Channel[],
  ) {}

  get start() {
    return this.frames[0].time;
  }

  get end() {
    return this.frames[this.frames.length - 1].time;
  }

  /** Index of the last frame at or before a time, leaving room for one after it. */
  indexAt(time: number): number {
    const next = this.frames.findIndex((frame) => frame.time > time);
    return Math.min(
      Math.max((next === -1 ? this.frames.length : next) - 1, 0),
      this.frames.length - 2,
    );
  }

  /** Both frames around `time`, or null while they load. */
  at(time: number): FieldMoment | null {
    const index = this.indexAt(time);
    const [from, to] = [this.decoded.get(index), this.decoded.get(index + 1)];
    this.request(index);
    if (!from || !to) return null;
    const [start, end] = [this.frames[index].time, this.frames[index + 1].time];
    return {
      from,
      to,
      mix: Math.min(Math.max((time - start) / (end - start), 0), 1),
      hoursApart: (end - start) / HOUR_MS,
    };
  }

  /** Values in physical units at a point, one per channel. Null while loading or out of range. */
  read(time: number, longitude: number, latitude: number): number[] | null {
    if (time < this.start || time > this.end) return null;
    const moment = this.at(time);
    if (!moment) return null;
    const [from, to] = [
      readPixel(moment.from, longitude, latitude),
      readPixel(moment.to, longitude, latitude),
    ];
    return this.channels.map(({ low, high, power }, i) => {
      const stored = (from[i] + (to[i] - from[i]) * moment.mix) / 255;
      return stored ** (1 / power) * (high - low) + low;
    });
  }

  isReady(time: number): boolean {
    const index = this.indexAt(time);
    // After a failed download, waiting forever would be worse than showing a gap.
    return this.failed || (this.decoded.has(index) && this.decoded.has(index + 1));
  }

  /** Decode what is needed now and download a little ahead of it. */
  private request(index: number): void {
    const last = Math.min(index + 1 + FRAMES_AHEAD, this.frames.length - 1);
    for (let i = index; i <= last; i++) {
      if (i <= index + 2) void this.decode(i, index);
      else void this.download(i).catch(() => {});
    }
  }

  private download(index: number): Promise<Blob> {
    const known = this.files.get(index);
    if (known) return known;
    const file = fetch(this.frames[index].url).then((response) => {
      if (!response.ok) throw new SourceError(SOURCE, "could not load.");
      return response.blob();
    });
    this.files.set(index, file);
    file.catch(() => this.files.delete(index));
    return file;
  }

  private async decode(index: number, shown: number): Promise<void> {
    if (this.decoded.has(index) || this.decoding.has(index)) return;
    this.decoding.add(index);
    try {
      // The pixels are data, so the browser must not adjust their colours.
      const bitmap = await createImageBitmap(await this.download(index), {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
      this.decoded.set(index, bitmap);
      this.failed = false;
      this.trim(shown);
    } catch {
      this.failed = true;
    } finally {
      this.decoding.delete(index);
      this.onLoad();
    }
  }

  private trim(shown: number): void {
    const farthestFirst = [...this.decoded.keys()].sort(
      (a, b) => Math.abs(b - shown) - Math.abs(a - shown),
    );
    for (const index of farthestFirst.slice(0, Math.max(0, this.decoded.size - MAX_DECODED))) {
      this.decoded.get(index)?.close();
      this.decoded.delete(index);
    }
  }
}

const pixelCache = new WeakMap<ImageBitmap, ImageData>();

/** Stored channel values at a point, blended between the four grid points around it. */
function readPixel(bitmap: ImageBitmap, longitude: number, latitude: number): number[] {
  let image = pixelCache.get(bitmap);
  if (!image) {
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    pixelCache.set(bitmap, image);
  }
  const { data, width, height } = image;
  const x = ((((longitude + 180) % 360) + 360) % 360) * (width / 360);
  const y = Math.min(Math.max(((90 - latitude) / 180) * (height - 1), 0), height - 1);
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const at = (c: number, r: number, channel: number) =>
    data[(Math.min(r, height - 1) * width + (c % width)) * 4 + channel];
  return [0, 1, 2].map((channel) => {
    const top =
      at(column, row, channel) * (1 - x + column) + at(column + 1, row, channel) * (x - column);
    const bottom =
      at(column, row + 1, channel) * (1 - x + column) +
      at(column + 1, row + 1, channel) * (x - column);
    return top * (1 - y + row) + bottom * (y - row);
  });
}
