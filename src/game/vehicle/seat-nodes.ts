import * as THREE from "three";
import { int, ivec2, mix, texture, varying, vec3 } from "three/tsl";
import type { Node, NodeMaterial, TextureNode } from "three/webgpu";
import { PAINTED_ATTRIBUTE } from "./car-materials.ts";
import { applyNodePatches } from "./material-seam.ts";
import { carLookOf, type Rgb, vertexFloat } from "./car-look-stack.ts";
import { SEAT_ATTRIBUTE, SEAT_NODE_PATCH, SEAT_TEXELS, SEAT_TEXTURE_WIDTH, type SeatState, seatStateOf } from "./seat-draw.ts";

/** The WebGPU graph of a seat draw (`seat-draw.ts`): each vertex placed by its seat's matrix, and painted or lit in the seat's colour and glow, all read from the seat texture. */

type Vec4 = Node<"vec4">;
/** The seat texture's texels of a seat: the matrix's four columns, then its colour and its glow. */
const COLUMNS = 4;
const COLOUR_TEXEL = 4;
const GLOW_TEXEL = 5;

/** This frame's seat texture, and last frame's. */
const nowOf = (state: SeatState): THREE.DataTexture => state.texture;
const lastOf = (state: SeatState): THREE.DataTexture => state.lastTexture();

/** The seat texture `of` the draw being drawn: each seat draw has its own, and three shares one shader between the draws that agree on its key. */
function seatTexels(source: THREE.Material, of: (state: SeatState) => THREE.DataTexture): (index: number) => Vec4 {
  const state = seatStateOf(source);
  if (state === undefined) throw new Error("a seat material without its seat texture");
  const map: TextureNode = texture(of(state));
  const seat = int(vertexFloat(SEAT_ATTRIBUTE));
  let bound = false;
  return (index) => {
    const at = seat.mul(SEAT_TEXELS).add(index);
    const texel = map.load(ivec2(at.mod(SEAT_TEXTURE_WIDTH), at.div(SEAT_TEXTURE_WIDTH)));
    if (!bound) {
      bound = true;
      texel.onObjectUpdate(({ material }) => {
        const drawn = seatStateOf(material);
        if (drawn !== undefined) map.value = of(drawn);
      });
    }
    return texel;
  };
}

/** `seatM * vec4(p, 1)` and the normal the matrix's inverse transpose leaves (`seatVertex`): the columns are the first three texels' xyz, the translation the fourth's. */
function placed(texels: (index: number) => Vec4): { position: (point: Rgb) => Rgb; normal: (direction: Rgb) => Rgb } {
  const c0 = texels(0).xyz;
  const c1 = texels(1).xyz;
  const c2 = texels(2).xyz;
  const origin = texels(COLUMNS - 1).xyz;
  return {
    position: (point) => c0.mul(point.x).add(c1.mul(point.y)).add(c2.mul(point.z)).add(origin),
    normal: (direction) => {
      const scaled = vec3(direction.x.div(c0.dot(c0)), direction.y.div(c1.dot(c1)), direction.z.div(c2.dot(c2)));
      return c0.mul(scaled.x).add(c1.mul(scaled.y)).add(c2.mul(scaled.z));
    },
  };
}

function seatNodes(node: NodeMaterial, source: THREE.Material): void {
  const state = seatStateOf(source);
  if (state === undefined) return;
  applyNodePatches(state.base, node);
  const look = carLookOf(node);
  const rank = look.beginPatch();
  const texels = seatTexels(source, nowOf);
  const seat = placed(texels);
  look.add(look.positions, rank, seat.position);
  look.add(look.lastPositions, rank, (point) => placed(seatTexels(source, lastOf)).position(point));
  look.add(look.normalLocals, rank, seat.normal);
  if (state.look === "lamp") {
    const colour = varying(texels(COLOUR_TEXEL).rgb);
    const glow = varying(texels(GLOW_TEXEL).rgb);
    look.add(look.colours, rank, (value) => value.mul(colour));
    look.add(look.emissives, rank, (value) => value.mul(glow));
  }
  if (state.look === "tint") {
    const tone = varying(texels(COLOUR_TEXEL).rgb);
    const painted = vertexFloat(PAINTED_ATTRIBUTE);
    look.add(look.mapColours, rank, (value) => value.mul(mix(vec3(1), tone, painted)));
  }
}

/** Gives the seat draw its node graph; called when the WebGPU path boots. */
export function provideSeatNodes(): void {
  SEAT_NODE_PATCH.provide(seatNodes);
}
