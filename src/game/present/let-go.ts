import type * as THREE from "three";

/** The hooks an object of the scene may have of the game's own, which know the car or the engine that hung them there. */
const HOOKS = ["onBeforeRender", "onAfterRender", "onBeforeShadow", "onAfterShadow", "raycast"] as const;
const noHook = (): void => {};

/** Runs `then` when `material` is disposed, and is gone from it then: left on, it kept all it knows for as long as anything holds the material. */
export function onDisposed(material: THREE.Material, then: () => void): void {
  const gone = (): void => {
    material.removeEventListener("dispose", gone);
    then();
  };
  material.addEventListener("dispose", gone);
}

/**
 * Takes a disposed engine's `root` and all under it apart. three's WebGPU side has nodes and quads one to a page, each holding the last object, material and scene it served until another renderer's
 * take their place: whole, that one mesh led to its scene, its car and the engine, and 80 MB stayed after a switch back to WebGL.
 */
export function takeApart(root: THREE.Object3D): void {
  const all: THREE.Object3D[] = [];
  root.traverse((object) => all.push(object));
  for (const object of all) {
    object.clear();
    for (const hook of HOOKS) if (Object.hasOwn(object, hook)) object[hook] = noHook;
  }
}
