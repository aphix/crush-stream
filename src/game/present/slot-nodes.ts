import * as THREE from "three";
import { materialColor, materialReference } from "three/tsl";
import type { Node, NodeBuilder } from "three/webgpu";
import { once } from "../kernel/scalar.ts";

/**
 * three reads a material's texture slot (map, emissiveMap, ...) through one reference node shared by every material, whose texture each draw rewrites. A compile yields between shader stages,
 * so the draws that run meanwhile can swap a texture read with no sampler (a nearest data mask) for a filtered picture, or back, mid-build: the shader then samples a texture whose sampler it never declared, and its bindings
 * land at other indices than the layout's. One node per slot for each kind of texture keeps a node's texture the same kind whenever it is read.
 */
const FILTERED = new Map<string, Node>();
const DATA = new Map<string, Node>();
const reading: { builder: NodeBuilder | null } = { builder: null };

/** The `MaterialNode` methods the seam wraps. */
const SETUP = "setup";
const GET_CACHE = "getCache";

function readWithoutSampler(builder: NodeBuilder, texture: unknown): boolean {
  const read: unknown = Reflect.get(builder, "isUnfilterable");
  return texture instanceof THREE.Texture && typeof read === "function" && Reflect.apply(read, builder, [texture]) === true;
}

/** Gives each texture slot one reference node for the textures three reads with a sampler and another for those it reads without. Once. */
export const splitSlotNodes = once((): void => {
  const proto: object = Object.getPrototypeOf(materialColor);
  const getCache: unknown = Reflect.get(proto, GET_CACHE);
  const setup: unknown = Reflect.get(proto, SETUP);
  if (typeof getCache !== "function" || typeof setup !== "function") throw new Error("three's MaterialNode no longer has getCache and setup");
  Reflect.set(proto, SETUP, function (this: object, builder: NodeBuilder): unknown {
    reading.builder = builder;
    try {
      return Reflect.apply(setup, this, [builder]);
    } finally {
      reading.builder = null;
    }
  });
  Reflect.set(proto, GET_CACHE, function (this: object, property: string, type: string): unknown {
    const builder = reading.builder;
    if (type !== "texture" || builder === null) return Reflect.apply(getCache, this, [property, type]);
    const cache = readWithoutSampler(builder, Reflect.get(builder.material, property)) ? DATA : FILTERED;
    let node = cache.get(property);
    if (node === undefined) {
      node = materialReference(property, type);
      cache.set(property, node);
    }
    return node;
  });
});
