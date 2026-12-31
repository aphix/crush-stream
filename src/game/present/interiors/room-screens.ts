import * as THREE from "three";
import { CHANNEL, CHANNEL_COUNT, type Channel } from "../../world/openworld/screens.ts";
import type { Piece } from "../prefab-pieces.ts";
import { DARK_SCREEN, OLD_MOVIE, SCREEN_UV_GLSL } from "../screens/screen-atlas.ts";
import { cornersOf, LIGHT_FLOATS } from "./interior-pack.ts";

/** In the light stream of the lamps' mesh a TV's corner carries where on the picture it is (across, down) and this much more than its channel (`CHANNEL`); a lamp's carries 1. */
export const FIRST_SCREEN = 2;

/** A TV of a room as it is packed: its floor, its first corner in the room's slot, and what it shows. */
export type RoomScreen = { readonly level: number; readonly from: number; readonly corners: number; shown: Channel };

/** The picture of a TV, `width` by `height` m, facing along the piece's front at `x`. */
export function picture(width: number, height: number, x: number, y: number): THREE.BufferGeometry {
  const face = new THREE.PlaneGeometry(width, height).rotateY(Math.PI / 2).translate(x, y, 0);
  face.userData.screen = true;
  return face;
}

/** The TVs among a room's lights `glow`, all off. */
export function screensOf(glow: readonly Piece[]): RoomScreen[] {
  const screens: RoomScreen[] = [];
  let from = 0;
  for (const [geometry] of glow) {
    const corners = cornersOf(geometry);
    if (geometry.userData.screen === true) screens.push({ level: Number(geometry.userData.level), from, corners, shown: CHANNEL.off });
    from += corners;
  }
  return screens;
}

/** The light stream of a room's lamps and screens (`PackedMesh.add`): full light, its last float a piece's phase where it is lit in time (`onBeat`) and 1 where it is steady; a TV's as `FIRST_SCREEN` says, off. */
export function glowStream(glow: readonly Piece[]): Float32Array {
  const light = new Float32Array(glow.reduce((sum, [geometry]) => sum + cornersOf(geometry), 0) * LIGHT_FLOATS).fill(1);
  let at = 0;
  for (const [geometry] of glow) {
    const { phase, screen } = geometry.userData as { phase?: number; screen?: boolean };
    const corners = cornersOf(geometry);
    for (let corner = 0; corner < corners; corner++, at += LIGHT_FLOATS) {
      if (phase !== undefined) light[at + 3] = phase;
      if (screen !== true) continue;
      const vertex = geometry.index === null ? corner : geometry.index.getX(corner);
      light[at] = geometry.getAttribute("uv").getX(vertex);
      light[at + 1] = 1 - geometry.getAttribute("uv").getY(vertex);
      light[at + 2] = FIRST_SCREEN + CHANNEL.off;
    }
  }
  return light;
}

/** GLSL for the lamps' material: at each corner where its picture is in the atlas now, whether it is a screen (1 off, 2 on) and whether an old movie; and what a fragment of it shows in place of the lamp's colour. */
export const ROOM_SCREEN_GLSL = {
  vertexHead: `uniform float screenCells[${CHANNEL_COUNT}];
varying vec4 vScreen;
${SCREEN_UV_GLSL}`,
  vertex: `int channel = int(light.z + 0.5) - ${FIRST_SCREEN};
vScreen = channel < 0 ? vec4(0.0) : vec4(screenUv(screenCells[channel], light.xy), channel == 0 ? 1.0 : 2.0, channel == ${CHANNEL.movie} ? 1.0 : 0.0);`,
  fragmentHead: `uniform sampler2D screenMap;
varying vec4 vScreen;`,
  fragment: `vec3 picture = texture2D(screenMap, vScreen.xy).rgb;
picture = mix(picture, dot(picture, vec3(0.3, 0.59, 0.11)) * vec3(${OLD_MOVIE.red}, ${OLD_MOVIE.green}, ${OLD_MOVIE.blue}), vScreen.w);
if (vScreen.z > 0.5) diffuseColor.rgb = vScreen.z > 1.5 ? picture : vec3(${DARK_SCREEN});`,
} as const;
