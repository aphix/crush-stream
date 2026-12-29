import * as THREE from "three";
import { MAT } from "../kernel/material-ids.ts";
import { GROUND_LEVEL } from "../scenes/constants.ts";
import { groundMesh } from "../scenes/ground-stack.ts";
import { uploadRange } from "../vehicle/buffer-store.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import { PREFABS } from "../world/catalog.ts";
import { PREFAB } from "../world/constants.ts";
import { ROAD_LIFT } from "./track-mesh.ts";

/** A patch at its widest (m): half its length toward the street and along the curb, and how far its middle lies toward the street from its foot. */
const PATCH = { toStreet: 1.8, along: 1.5, shift: 0.45 } as const;
/** It lies this far (m) over the paving and the road, and its fold this far out from the curb's face: a lamp pool's lift, clear of what it lies on at any distance the depth buffer has. */
const PATCH_LIFT = 0.02;
const FOLD_OUT = 0.008;
/** Water over paving: nearly black, a mirror at a glance; the paving shows through by what `PATCH_COVER` leaves. */
const PATCH_COLOUR = 0x0b0d10;
const PATCH_ROUGHNESS = 0.05;
const PATCH_COVER = 0.62;
/** The outline's picture: texels a side, the share of its half side the shore wanders about, and how wide the shore fades (a share too). */
const SHORE = { texels: 128, at: 0.8, fade: 0.12 } as const;
/** Three strips of two rows of two corners: over the paving, down the curb's face, over the road. Each has its own corners, as each faces its own way. */
const STRIPS = 3;
const CURB = 1;
const STRIP_VERTICES = 4;
const VERTICES = STRIPS * STRIP_VERTICES;
const INDICES = STRIPS * 6;

/** White, its alpha 1 inside a ragged shore and 0 at the picture's edge. */
function shoreTexture(): THREE.DataTexture {
  const { texels, at, fade } = SHORE;
  const data = new Uint8Array(texels * texels * 4).fill(255);
  for (let row = 0; row < texels; row++) {
    for (let column = 0; column < texels; column++) {
      const x = ((column + 0.5) / texels) * 2 - 1;
      const y = ((row + 0.5) / texels) * 2 - 1;
      const angle = Math.atan2(y, x);
      const shore = at + 0.07 * Math.sin(3 * angle + 1) + 0.05 * Math.sin(5 * angle + 4) + 0.04 * Math.sin(9 * angle + 2);
      data[(row * texels + column) * 4 + 3] = 255 * Math.max(0, Math.min(1, (shore - Math.sqrt(x * x + y * y)) / fade));
    }
  }
  const texture = new THREE.DataTexture(data, texels, texels);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Wet patches on a sidewalk and the street beside it, folded down over the curb between them: dark, smooth water, up to `most` in one draw. */
export class WetPatches {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly corners: THREE.BufferAttribute;
  private readonly normals: THREE.BufferAttribute;
  private readonly tints: THREE.BufferAttribute;
  private readonly uvs: THREE.BufferAttribute;
  /** Per corner: how far (m) it lies toward the street and along the curb from its patch's foot. */
  private readonly lie: Float32Array;
  private readonly laid: Uint8Array;

  constructor(most: number) {
    this.laid = new Uint8Array(most);
    this.lie = new Float32Array(most * VERTICES * 2);
    this.corners = new THREE.BufferAttribute(new Float32Array(most * VERTICES * 3), 3);
    this.normals = new THREE.BufferAttribute(new Float32Array(most * VERTICES * 3), 3);
    this.tints = new THREE.BufferAttribute(new Float32Array(most * VERTICES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.uvs = new THREE.BufferAttribute(new Float32Array(most * VERTICES * 2), 2).setUsage(THREE.DynamicDrawUsage);
    const index = new Uint16Array(most * INDICES);
    for (let strip = 0; strip < most * STRIPS; strip++) {
      const first = strip * STRIP_VERTICES;
      index.set([first, first + 1, first + 2, first + 2, first + 1, first + 3], strip * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.corners);
    geometry.setAttribute("normal", this.normals);
    geometry.setAttribute("color", this.tints);
    geometry.setAttribute("uv", this.uvs);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.boundingSphere = new THREE.Sphere();
    const material = tagMaterial(new THREE.MeshStandardMaterial({ color: PATCH_COLOUR, roughness: PATCH_ROUGHNESS, metalness: 0, map: shoreTexture(), vertexColors: true, transparent: true }), MAT.WATER);
    this.mesh = groundMesh(geometry, material, GROUND_LEVEL.decal);
    this.mesh.visible = false;
    // As the spray: culled only while it lies somewhere, so a warm-up reaches it.
    this.mesh.frustumCulled = false;
  }

  /** Patch `row` lies round `foot`, on a sidewalk whose curb is `curb` m off along the unit (`toX`, `toZ`), the way to the street; dry until `set`. */
  lay(row: number, foot: { readonly x: number; readonly y: number; readonly z: number }, toX: number, toZ: number, curb: number): void {
    const fold = curb + FOLD_OUT;
    for (let corner = 0; corner < VERTICES; corner++) {
      const strip = Math.floor(corner / STRIP_VERTICES);
      const toStreet = corner < 2 ? PATCH.shift - PATCH.toStreet : corner >= VERTICES - 2 ? PATCH.shift + PATCH.toStreet : fold;
      const along = corner % 2 === 0 ? -PATCH.along : PATCH.along;
      const at = row * VERTICES + corner;
      this.lie[at * 2] = toStreet;
      this.lie[at * 2 + 1] = along;
      const top = corner < STRIP_VERTICES + 2 ? PREFABS[PREFAB.sidewalk].size[1] : ROAD_LIFT;
      this.corners.setXYZ(at, foot.x + toStreet * toX - along * toZ, foot.y + top + PATCH_LIFT, foot.z + toStreet * toZ + along * toX);
      // Upright on the curb's face too, they would lie in it: the material's grain then divides by nothing, and the bloom spreads that.
      if (strip === CURB) this.normals.setXYZ(at, toX, 0, toZ);
      else this.normals.setXYZ(at, 0, 1, 0);
      this.tints.setXYZW(at, 1, 1, 1, 0);
    }
    this.laid[row] = 1;
    this.changed();
  }

  /** Patch `row` has spread to `spread` (0 to 1) of its widest and is `wet` (0 dry, 1 under water). */
  set(row: number, spread: number, wet: number): void {
    const uv = this.uvs.array;
    const tint = this.tints.array;
    const shrink = 1 / Math.max(spread, 0.05);
    for (let at = row * VERTICES; at < (row + 1) * VERTICES; at++) {
      uv[at * 2] = 0.5 + (this.lie[at * 2]! * shrink - PATCH.shift) / (2 * PATCH.toStreet);
      uv[at * 2 + 1] = 0.5 + (this.lie[at * 2 + 1]! * shrink) / (2 * PATCH.along);
      tint[at * 4 + 3] = PATCH_COVER * wet;
    }
    uploadRange(this.uvs, row * VERTICES * 2, VERTICES * 2);
    uploadRange(this.tints, row * VERTICES * 4, VERTICES * 4);
  }

  /** Patch `row` is gone. */
  lift(row: number): void {
    this.laid[row] = 0;
    this.corners.array.fill(0, row * VERTICES * 3, (row + 1) * VERTICES * 3);
    this.changed();
  }

  private changed(): void {
    this.corners.needsUpdate = true;
    this.normals.needsUpdate = true;
    this.tints.needsUpdate = true;
    const bounds = this.mesh.geometry.boundingSphere!.makeEmpty();
    const corner = new THREE.Vector3();
    for (let at = 0; at < this.corners.count; at++) if (this.laid[Math.floor(at / VERTICES)] === 1) bounds.expandByPoint(corner.fromBufferAttribute(this.corners, at));
    this.mesh.visible = !bounds.isEmpty();
    this.mesh.frustumCulled = this.mesh.visible;
  }

  /** What the scene's own walk over meshes does not free. */
  dispose(): void {
    this.mesh.material.map?.dispose();
  }
}
