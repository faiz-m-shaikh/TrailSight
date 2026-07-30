/**
 * Draws a weather field into a canvas on the GPU, for any moment and any part of the world.
 *
 * Each pixel is blended between two model hours and smoothed between grid points, then coloured.
 * Both map engines use the resulting canvas.
 */

import {
  CURVES,
  GEOMAGNETIC_POLE,
  OVATION_REACH_MS,
  type KpReading,
  type Ovation,
} from "@/core/aurora";
import { mercatorY, type Bounds } from "@/core/geo";
import { HOUR_MS } from "@/core/weather";
import type { Channel, FieldMoment } from "./fieldFrames";
import { subsolarPoint } from "./sun";
import { rampColor, rampRange, type Ramp, type WeatherView } from "./views";

const RAMP_SIZE = 256;
/** How strongly night darkens the map under the aurora. */
const NIGHT_VEIL = "0.34";

export interface AuroraInputs {
  kp: KpReading[];
  ovation: Ovation | null;
}

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 position;
void main() {
  position = corner * 0.5 + 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const interpolation = (name: string, points: readonly (readonly [number, number])[]) => `
float ${name}(float x) {
  ${points
    .slice(1)
    .map(([x1, y1], i) => {
      const [x0, y0] = points[i];
      const [a, b, c, d] = [x0, y0, x1, y1].map((v) => v.toFixed(3));
      return `if (x < ${c}) return mix(${b}, ${d}, clamp((x - (${a})) / (${c} - (${a})), 0.0, 1.0));`;
    })
    .join("\n  ")}
  return ${points[points.length - 1][1].toFixed(3)};
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 position;
out vec4 color;

uniform sampler2D fromFrame, toFrame, ramp, snowRamp, ovation, steerFrom, steerTo;
uniform float blend, kp, ovationWeight, steerBlend;
uniform float hoursApart;        // between the two frames; 0 keeps the field in place
uniform vec3 steerChannel;
uniform int kind;
uniform bool mercator;
uniform vec4 bounds;             // west, bottom, east, top; vertical in the canvas projection
uniform vec2 rampRange, snowRange;
uniform vec3 channelA, channelB; // low, high, power
uniform vec2 subsolar;

const float PI = 3.141592653589793;

// B-spline smoothing from four bilinear reads. It hides the model's grid without inventing peaks.
vec4 smoothRead(sampler2D frame, vec2 at) {
  vec2 size = vec2(textureSize(frame, 0));
  vec2 pixel = at * size - 0.5;
  vec2 f = fract(pixel);
  vec2 base = pixel - f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 near = w0 + w1, far = w2 + w3;
  vec2 a = (base - 0.5 + w1 / near) / size, b = (base + 1.5 + w3 / far) / size;
  return mix(
    mix(texture(frame, b), texture(frame, vec2(a.x, b.y)), near.x),
    mix(texture(frame, vec2(b.x, a.y)), texture(frame, a), near.x),
    near.y);
}

float decode(float stored, vec3 channel) {
  return pow(stored, 1.0 / channel.z) * (channel.y - channel.x) + channel.x;
}

vec2 gridAt(sampler2D frame, float lon, float lat) {
  vec2 size = vec2(textureSize(frame, 0));
  return vec2(fract((lon + 180.0) / 360.0) + 0.5 / size.x,
              ((90.0 - lat) / 180.0 * (size.y - 1.0) + 0.5) / size.y);
}

// How far the wind aloft carries weather in an hour, in texture coordinates.
vec2 driftPerHour(float lon, float lat) {
  vec2 at = gridAt(steerFrom, lon, lat);
  vec2 stored = mix(smoothRead(steerFrom, at).rg, smoothRead(steerTo, at).rg, steerBlend);
  vec2 wind = vec2(decode(stored.r, steerChannel), decode(stored.g, steerChannel));
  vec2 degreesPerHour = wind / 111.32 / vec2(max(cos(radians(lat)), 0.15), 1.0);
  return degreesPerHour * vec2(1.0 / 360.0, -1.0 / 180.0);
}

// The value around a point, coarse enough to compare two frames without picking up their noise.
float roughly(sampler2D frame, vec2 at) {
  vec2 reach = 1.75 / vec2(textureSize(frame, 0));
  return 0.25 * (texture(frame, at + reach).r + texture(frame, at - reach).r
    + texture(frame, at + reach * vec2(1.0, -1.0)).r + texture(frame, at + reach * vec2(-1.0, 1.0)).r);
}

// Follows weather from one frame to the next instead of fading it out here and in there. Fog and
// mountain clouds stay put while the wind blows through, so the better match of the two wins.
vec4 between(vec2 at, float lon, float lat) {
  vec4 from = smoothRead(fromFrame, at), to = smoothRead(toFrame, at);
  vec4 still = mix(from, to, blend);
  if (hoursApart == 0.0) return still;
  vec2 drift = driftPerHour(lon, lat) * hoursApart;
  vec2 origin = at - drift * blend, target = at + drift * (1.0 - blend);
  vec4 left = smoothRead(fromFrame, origin), reached = smoothRead(toFrame, target);
  float stillError = abs(roughly(fromFrame, at) - roughly(toFrame, at));
  float movedError = abs(roughly(fromFrame, origin) - roughly(toFrame, target));
  float moved = smoothstep(0.25, 0.6, (stillError + 0.04) / (stillError + movedError + 0.08));
  return mix(still, mix(left, reached, blend), moved);
}

vec4 lookUp(sampler2D colors, vec2 range, float value) {
  float at = clamp((value - range.x) / (range.y - range.x), 0.0, 1.0);
  return texture(colors, vec2((at * float(${RAMP_SIZE - 1}) + 0.5) / float(${RAMP_SIZE}), 0.5));
}
${interpolation("marginCurve", CURVES.margin)}
${interpolation("brightnessCurve", CURVES.brightness)}
${interpolation("cloudCurve", CURVES.cloud)}
${interpolation("darknessCurve", CURVES.darkness)}
${interpolation("ovationCurve", CURVES.ovation)}

// Height of the sun over the horizon, in degrees.
float sunAt(float lat, float lon) {
  float phi = radians(lat), tilt = radians(subsolar.y);
  return degrees(asin(sin(phi) * sin(tilt) + cos(phi) * cos(tilt) * cos(radians(lon - subsolar.x))));
}

// The same model as core/aurora.ts, without moonlight, which is minor at this scale.
float auroraIndex(float lat, float lon, float cloud) {
  float phi = radians(lat), pole = radians(${GEOMAGNETIC_POLE.latitude.toFixed(2)});
  float dLon = radians(lon - (${GEOMAGNETIC_POLE.longitude.toFixed(2)}));
  float magnetic = degrees(asin(clamp(sin(phi) * sin(pole) + cos(phi) * cos(pole) * cos(dLon), -1.0, 1.0)));
  float activity = marginCurve(abs(magnetic) - (66.5 - 2.0 * kp)) * brightnessCurve(kp);
  if (ovationWeight > 0.0) {
    float seen = 0.0;
    for (int step = 0; step <= 6; step++) {
      float row = lat + sign(lat) * float(step);
      if (abs(row) > 90.0) break;
      float value = texture(ovation, vec2((lon + 0.5) / 360.0, (row + 90.5) / 181.0)).r * 255.0;
      seen = max(seen, ovationCurve(value) * (1.0 - float(step) / 8.0));
    }
    activity = mix(activity, seen, ovationWeight);
  }
  return 100.0 * activity * cloudCurve(cloud) * darknessCurve(sunAt(lat, lon));
}

void main() {
  float lon = mix(bounds.x, bounds.z, position.x);
  float vertical = mix(bounds.y, bounds.w, position.y);
  float lat = mercator ? degrees(2.0 * atan(exp(vertical)) - PI / 2.0) : vertical;
  vec4 stored = between(gridAt(fromFrame, lon, lat), lon, lat);
  float value = decode(stored.r, channelA);

  vec4 shade;
  if (kind == 1) {
    shade = lookUp(ramp, rampRange, length(vec2(value, decode(stored.g, channelB))));
  } else if (kind == 2) {
    shade = mix(lookUp(ramp, rampRange, value), lookUp(snowRamp, snowRange, value),
                smoothstep(0.3, 0.7, stored.g));
  } else if (kind == 3) {
    shade = lookUp(ramp, rampRange, auroraIndex(lat, lon, value));
    // Night lies over the map like dusk, which shows where it is dark enough at all.
    float night = ${NIGHT_VEIL} * darknessCurve(sunAt(lat, lon));
    shade = vec4(mix(vec3(0.04, 0.08, 0.16), shade.rgb, shade.a), shade.a + night * (1.0 - shade.a));
  } else {
    shade = lookUp(ramp, rampRange, value);
  }
  color = vec4(shade.rgb * shade.a, shade.a);
}`;

const KINDS: Partial<Record<WeatherView["id"], number>> = {
  wind: 1,
  rain: 2,
  aurora: 3,
};
const TEXTURE_UNITS = {
  fromFrame: 0,
  toFrame: 1,
  ramp: 2,
  snowRamp: 3,
  ovation: 4,
  steerFrom: 5,
  steerTo: 6,
} as const;

export class FieldRenderer {
  readonly canvas = document.createElement("canvas");
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private textures: Record<keyof typeof TEXTURE_UNITS, WebGLTexture>;
  private locations = new Map<string, WebGLUniformLocation | null>();
  /** What each texture unit holds, so unchanged data is not uploaded again. */
  private uploaded = new Map<keyof typeof TEXTURE_UNITS, unknown>();

  constructor() {
    const gl = this.canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL 2 is not available.");
    this.gl = gl;
    this.program = createProgram(gl);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(this.program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    this.textures = Object.fromEntries(
      Object.entries(TEXTURE_UNITS).map(([name, unit]) => {
        gl.uniform1i(this.uniform(name), unit);
        return [name, createTexture(gl, unit)];
      }),
    ) as typeof this.textures;
  }

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  draw(options: {
    view: WeatherView;
    moment: FieldMoment;
    channels: readonly Channel[];
    bounds: Bounds;
    projection: "mercator" | "geographic";
    time: number;
    aurora?: AuroraInputs;
    /** Wind that carries the field along. */
    steering?: { moment: FieldMoment; channel: Channel };
  }): void {
    const { gl } = this;
    const { view, moment, channels, bounds, projection, time, aurora, steering } = options;
    const vertical = projection === "mercator" ? mercatorY : (latitude: number) => latitude;

    this.setTexture("fromFrame", moment.from, () => this.uploadImage(moment.from));
    this.setTexture("toFrame", moment.to, () => this.uploadImage(moment.to));
    this.setTexture("ramp", view.ramp, () => this.uploadRamp(view.ramp));
    if (view.snowRamp) {
      this.setTexture("snowRamp", view.snowRamp, () => this.uploadRamp(view.snowRamp!));
      gl.uniform2f(this.uniform("snowRange"), ...rampRange(view.snowRamp));
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform1i(this.uniform("kind"), KINDS[view.id] ?? 0);
    gl.uniform1i(this.uniform("mercator"), projection === "mercator" ? 1 : 0);
    gl.uniform1f(this.uniform("blend"), moment.mix);
    gl.uniform2f(this.uniform("rampRange"), ...rampRange(view.ramp));
    gl.uniform4f(
      this.uniform("bounds"),
      bounds.west,
      vertical(bounds.south),
      bounds.east,
      vertical(bounds.north),
    );
    const [a, b = a] = channels;
    gl.uniform3f(this.uniform("channelA"), a.low, a.high, a.power);
    gl.uniform3f(this.uniform("channelB"), b.low, b.high, b.power);
    if (aurora) this.setAurora(aurora, time);
    gl.uniform1f(this.uniform("hoursApart"), steering ? moment.hoursApart : 0);
    if (steering) {
      const { from, to, mix } = steering.moment;
      const { low, high, power } = steering.channel;
      this.setTexture("steerFrom", from, () => this.uploadImage(from));
      this.setTexture("steerTo", to, () => this.uploadImage(to));
      gl.uniform1f(this.uniform("steerBlend"), mix);
      gl.uniform3f(this.uniform("steerChannel"), low, high, power);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  clear(): void {
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  dispose(): void {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private setAurora({ kp, ovation }: AuroraInputs, time: number): void {
    const { gl } = this;
    gl.uniform1f(this.uniform("kp"), smoothKp(kp, time));
    const sun = subsolarPoint(time);
    gl.uniform2f(this.uniform("subsolar"), sun.longitude, sun.latitude);
    if (ovation) this.setTexture("ovation", ovation, () => this.uploadOvation(ovation));
    gl.uniform1f(
      this.uniform("ovationWeight"),
      ovation ? ovationWeight(time - ovation.validAt) : 0,
    );
  }

  private uniform(name: string): WebGLUniformLocation | null {
    if (!this.locations.has(name)) {
      this.locations.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.locations.get(name)!;
  }

  private setTexture(name: keyof typeof TEXTURE_UNITS, content: unknown, upload: () => void): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNITS[name]);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[name]);
    if (this.uploaded.get(name) === content) return;
    this.uploaded.set(name, content);
    upload();
  }

  private uploadImage(image: ImageBitmap): void {
    const { gl } = this;
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  }

  private uploadRamp(ramp: Ramp): void {
    const { gl } = this;
    const [low, high] = rampRange(ramp);
    const pixels = Uint8Array.from(
      Array.from({ length: RAMP_SIZE }, (_, i) =>
        rampColor(ramp, low + ((high - low) * i) / (RAMP_SIZE - 1)),
      ).flat(),
    );
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, RAMP_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }

  private uploadOvation({ values }: Ovation): void {
    const { gl } = this;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const pixels = Uint8Array.from(values.flat());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 360, 181, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  }
}

/** Fades from NOAA's short-term map to the Kp estimate instead of switching abruptly. */
export function ovationWeight(offsetMs: number): number {
  const distance = Math.abs(offsetMs) / OVATION_REACH_MS;
  return Math.min(Math.max((1 - distance) * 3, 0), 1);
}

/** Kp is published per three hours. Easing between the middles avoids jumps while playing. */
export function smoothKp(series: KpReading[], time: number): number {
  const middle = (reading: KpReading) => reading.time + 1.5 * HOUR_MS;
  const next = series.findIndex((reading) => middle(reading) > time);
  if (next === -1) return series[series.length - 1]?.kp ?? 0;
  if (next === 0) return series[0].kp;
  const [a, b] = [series[next - 1], series[next]];
  return a.kp + ((b.kp - a.kp) * (time - middle(a))) / (middle(b) - middle(a));
}

function createTexture(gl: WebGL2RenderingContext, unit: number): WebGLTexture {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  }
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  }
  // A placeholder keeps an unused sampler valid.
  const blank = new Uint8Array(4);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, blank);
  return texture;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`Weather shader: ${gl.getShaderInfoLog(shader)}`);
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}
