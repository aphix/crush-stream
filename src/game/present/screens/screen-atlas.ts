import * as THREE from "three";
import { CHANNEL, CHANNEL_COUNT } from "../../world/openworld/screens.ts";
import { LOOP, LOOPS, PHONE_LOOP, PHONE_LOOPS, PICTURE } from "./screen-pictures.ts";

/** The atlas is this many pictures across and down, and a picture is read this share of itself inside its edges, so that none shows its neighbour. */
export const SCREEN_GRID = { columns: 8, rows: 13 } as const;
export const SCREEN_INSET = 0.012;
/** A phone's atlas has pictures this share of the others' size. */
const SMALL = 0.625;
/** The old movie is the driving game in this gray. */
export const OLD_MOVIE = { red: 1.02, green: 0.97, blue: 0.86 } as const;
/** A TV that is off (linear). */
export const DARK_SCREEN = 0.006;

/** Each channel's first picture in the atlas, and how many of its pictures it shows a second. */
const PLAYS: Readonly<Record<number, { readonly first: number; readonly rate: number }>> = {
  [CHANNEL.ball]: { first: 0, rate: 5 },
  [CHANNEL.cartoon]: { first: LOOP, rate: 6 },
  [CHANNEL.weather]: { first: 2 * LOOP, rate: 4 },
  [CHANNEL.news]: { first: 3 * LOOP, rate: 4 },
  [CHANNEL.movie]: { first: 4 * LOOP, rate: 5 },
  [CHANNEL.racer]: { first: 4 * LOOP, rate: 8 },
  [CHANNEL.jumper]: { first: 5 * LOOP, rate: 8 },
};
/** The light (linear) each channel throws into its room: its pictures' mean, and the old movie's in its gray. */
const GLOWS: Readonly<Record<number, readonly [number, number, number]>> = {
  [CHANNEL.ball]: [0.143, 0.221, 0.079],
  [CHANNEL.cartoon]: [0.299, 0.549, 0.482],
  [CHANNEL.weather]: [0.28, 0.218, 0.232],
  [CHANNEL.news]: [0.231, 0.13, 0.176],
  [CHANNEL.movie]: [0.09, 0.085, 0.075],
  [CHANNEL.racer]: [0.105, 0.041, 0.117],
  [CHANNEL.jumper]: [0.306, 0.559, 0.406],
};
/** A screen's light wavers by this much of itself, on two slow waves (Hz): under two swells a second, where three flashes can harm. */
const WAVER = { by: 0.16, slow: 0.37, quick: 0.83 } as const;
/** The color (sRGB) of the light a TV on `channel` throws, at its full. */
export function screenColor(channel: number): number {
  const [red, green, blue] = GLOWS[channel]!;
  const most = Math.max(red, green, blue);
  return new THREE.Color(red / most, green / most, blue / most).getHex();
}
const PHONES_FROM = LOOPS.length * LOOP;
/** A phone's picture changes this often (Hz): with the thumb's stroke. */
const PHONE_RATE = 0.45;

/** What the screens' shaders read, in both renderers: the atlas (one dark texel until `makeScreens`), and by `CHANNEL` the picture each shows now. */
export const SCREEN_MAP: { value: THREE.Texture } = { value: darkTexel() };
export const SCREEN_CELLS = { value: new Float32Array(CHANNEL_COUNT) };
/** By `CHANNEL`, the light its TVs throw now (linear r, g, b). */
export const SCREEN_GLOW = { value: new Float32Array(3 * CHANNEL_COUNT) };

const clock = { seconds: 0 };

function darkTexel(): THREE.DataTexture {
  const texel = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  texel.minFilter = THREE.LinearFilter;
  texel.magFilter = THREE.LinearFilter;
  texel.needsUpdate = true;
  return texel;
}

/** The atlas: every loop drawn once into one canvas, picture after picture, the first row on top. */
function drawnAtlas(small: boolean): THREE.CanvasTexture {
  const share = small ? SMALL : 1;
  const [width, height] = [PICTURE.width * share, Math.ceil(PICTURE.height * share)];
  const canvas = document.createElement("canvas");
  canvas.width = width * SCREEN_GRID.columns;
  canvas.height = height * SCREEN_GRID.rows;
  const pen = canvas.getContext("2d")!;
  const loops = [...LOOPS.map((draw) => ({ draw, count: LOOP })), ...PHONE_LOOPS.map((draw) => ({ draw, count: PHONE_LOOP }))];
  let cell = 0;
  for (const { draw, count } of loops) {
    for (let at = 0; at < count; at++, cell++) {
      pen.save();
      pen.translate((cell % SCREEN_GRID.columns) * width, Math.floor(cell / SCREEN_GRID.columns) * height);
      pen.scale(width / PICTURE.width, height / PICTURE.height);
      pen.beginPath();
      pen.rect(0, 0, PICTURE.width, PICTURE.height);
      pen.clip();
      draw(pen, at);
      pen.restore();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 4;
  return texture;
}

/** Draws the atlas the first time a city needs it; `small`: for a phone. Until then every screen is dark. */
export function makeScreens(small: boolean): void {
  if (!(SCREEN_MAP.value instanceof THREE.CanvasTexture)) SCREEN_MAP.value = drawnAtlas(small);
}

/** Once a frame: every channel's picture moves on, `dt` s of the game's time. */
export function turnScreens(dt: number): void {
  clock.seconds += dt;
  for (let channel = 1; channel < CHANNEL_COUNT; channel++) {
    const { first, rate } = PLAYS[channel]!;
    SCREEN_CELLS.value[channel] = first + (Math.floor(clock.seconds * rate) % LOOP);
    const turn = 2 * Math.PI * (clock.seconds % 100);
    const waver = 1 - WAVER.by * (1 + 0.5 * Math.sin(WAVER.slow * turn + channel) + 0.5 * Math.sin(WAVER.quick * turn + 2 * channel));
    const glow = GLOWS[channel]!;
    for (let part = 0; part < 3; part++) SCREEN_GLOW.value[3 * channel + part] = glow[part]! * waver;
  }
}

/** The picture on the phone `who` reads now: a feed or a chat, by who it is. */
export function phoneCell(who: number): number {
  return PHONES_FROM + PHONE_LOOP * (who % PHONE_LOOPS.length) + (Math.floor(clock.seconds * PHONE_RATE + who * 0.618) % PHONE_LOOP);
}

/** GLSL: where in the atlas the point `at` (0 to 1 across and down) of picture `cell` is. */
export const SCREEN_UV_GLSL = /* glsl */ `
vec2 screenUv(float cell, vec2 at) {
  vec2 corner = vec2(mod(cell, ${SCREEN_GRID.columns.toFixed(1)}), floor(cell / ${SCREEN_GRID.columns.toFixed(1)}));
  return (corner + ${SCREEN_INSET} + at * ${1 - 2 * SCREEN_INSET}) / vec2(${SCREEN_GRID.columns.toFixed(1)}, ${SCREEN_GRID.rows.toFixed(1)});
}`;
