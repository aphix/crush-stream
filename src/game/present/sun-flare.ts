import * as THREE from "three";
import { float, Fn, If, max, pow, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import type { PostDrive } from "./gpu-frame.ts";

/** The lens's reflections of the sun, on the line from it through the picture's middle: how far along (0 the sun, 1 the middle), the radius (share of the picture's height), the share of the sun's light, and its tint. */
const GHOSTS = [
  { along: 0.55, radius: 0.03, light: 0.05, tint: [1, 0.75, 0.5] },
  { along: 1.35, radius: 0.055, light: 0.03, tint: [0.5, 0.9, 0.7] },
  { along: 1.7, radius: 0.022, light: 0.06, tint: [0.6, 0.7, 1] },
  { along: 2.2, radius: 0.11, light: 0.018, tint: [1, 0.6, 0.8] },
] as const;
/** The glare round the sun: its share of the light, and the distance (share of the picture's height) at which it has fallen to a third. */
const GLARE_LIGHT = 0.22;
const GLARE_REACH = 0.07;
/** Where the disc is looked for, as shares of its radius from its middle; it is seen where the scene is at least as bright as the sky's sun, not as a wall before it. */
const LOOKS = [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]] as const;
const DISC_RADIUS = 0.025;
const SEEN_FROM = 0.8;
const SEEN_FULL = 1;
/** The flare fades as the sun nears the picture's edge, past which nothing can be asked of it. */
const EDGE = 0.05;

const toSun = new THREE.Vector3();

/** `out` = the sun's place in the picture (0 to 1, y down) and how much of its flare is left by the picture's edge (z; 0 with the sun out of the picture). */
export function sunInPicture(sun: THREE.DirectionalLight, camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
  toSun.subVectors(sun.position, sun.target.position).transformDirection(camera.matrixWorldInverse);
  if (toSun.z >= 0) return out.set(0, 0, 0);
  toSun.applyMatrix4(camera.projectionMatrix);
  const inside = Math.min(1 - Math.abs(toSun.x), 1 - Math.abs(toSun.y)) / 2;
  return out.set(toSun.x / 2 + 0.5, 0.5 - toSun.y / 2, THREE.MathUtils.smoothstep(inside, 0, EDGE));
}

/** The sun of a scene and the camera that looks at it. */
export type SunSeen = { sun: THREE.DirectionalLight; camera: THREE.PerspectiveCamera };

/** The scene's sun: the one directional light that casts a shadow. */
export function sunOf(scene: THREE.Scene): THREE.DirectionalLight {
  let sun: THREE.DirectionalLight | null = null;
  scene.traverse((object) => {
    if (object instanceof THREE.DirectionalLight && object.castShadow) sun = object;
  });
  if (sun === null) throw new Error("the scene has no sun to flare in the lens");
  return sun;
}

/** The light the lens throws over the picture from the scene's `sun` where `scene`, drawn by `camera`, shows it. Restrained: a glare and four faint discs. */
export function sunFlare({ sun, camera }: SunSeen, scene: TextureNode, position: Node<"vec2">, drive: PostDrive): Node<"vec3"> {
  const at = uniform(new THREE.Vector3());
  at.onRenderUpdate(() => sunInPicture(sun, camera, at.value));
  const light = uniform(new THREE.Color());
  light.onRenderUpdate(() => light.value.copy(sun.color).multiplyScalar(sun.intensity * drive.flare));
  const aspect = uniform(1).onRenderUpdate(() => camera.aspect);
  return Fn(() => {
    const flare = vec3(0).toVar("lensLight");
    If(at.z.greaterThan(0), () => {
      const seen = float(0).toVar("lensSeesSun");
      for (const [x, y] of LOOKS) {
        const look = scene.sample(at.xy.add(vec2(float(x * DISC_RADIUS).div(aspect), y * DISC_RADIUS))).rgb;
        seen.addAssign(smoothstep(SEEN_FROM, SEEN_FULL, max(look.r, max(look.g, look.b))));
      }
      const square = vec2(aspect, 1);
      const away = position.sub(at.xy).mul(square).length();
      flare.assign(vec3(GLARE_LIGHT).mul(pow(away.div(GLARE_REACH).pow(2).add(1), -1.5)));
      const toMiddle = vec2(0.5).sub(at.xy);
      for (const { along, radius, light: share, tint } of GHOSTS) {
        const out = position.sub(at.xy.add(toMiddle.mul(along))).mul(square).length().div(radius);
        const disc = smoothstep(0.85, 1, out).oneMinus().mul(out.mul(out).add(1).mul(0.5));
        flare.addAssign(vec3(...tint).mul(disc.mul(share)));
      }
      flare.mulAssign(asNode(light, "vec3").mul(seen.mul(at.z).div(LOOKS.length)));
    });
    return flare;
  })();
}
