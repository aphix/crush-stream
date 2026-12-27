import type * as THREE from "three";
import { Fn, If, length, min, mix, smoothstep, step, textureSize, vec2, vec4 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import type { PostDrive } from "./gpu-frame.ts";
import { shutterShare } from "./shutter.ts";

/** The longest smear, as a share of the picture's height: past it the taps show as rows of ghosts. */
const LONGEST_SMEAR = 0.05;
/** A pixel that moves less than the first many pixels while the shutter is open stays sharp, one that moves the second many is smeared in full: the followed car's own sway is under it. */
const STILL_PIXELS = 1.5;
const MOVING_PIXELS = 4;
/** Taps along the smear, half to each side. */
const SMEAR_TAPS = 10;
/** A tap whose distance is over this many times the pixel's stands behind it, and shows through its smear. */
const BEHIND_PIXEL = 1.03;
/** Any other tap smears over the pixel only if it moves itself: not at all under the first share of the pixel's own motion, in full from the second. The followed car hardly moves, so it never does. */
const MOVES_FROM = 0.35;
const MOVES_FULL = 0.85;

/** What the scene pass keeps for the blur, at the scene's own size: `velocity` in clip units a frame, `depth` as `camera` projected it. */
export type SceneMotion = { velocity: TextureNode; depth: TextureNode; camera: THREE.Camera };

type BlurInputs = { sharp: Node<"vec3">; scene: TextureNode; position: Node<"vec2">; noise: Node<"float">; motion: SceneMotion; drive: PostDrive };

/** `sharp` smeared along each pixel's own motion while the shutter is open. */
export function motionBlurred({ sharp, scene, position, noise, motion, drive }: BlurInputs): Node<"vec3"> {
  const share = shutterShare(motion.camera, drive);
  const size = vec2(asNode(textureSize(scene), "vec2"));
  // Clip units are two a picture and grow upward; the picture's own grow downward.
  const moveAt = (at: Node<"vec2">) => motion.velocity.sample(at).xy.mul(vec2(0.5, -0.5)).mul(share);
  // One minus the depth goes as one over the distance: comparing two needs neither the camera's near nor its far.
  const nearnessAt = (at: Node<"vec2">) => motion.depth.sample(at).r.oneMinus();
  return Fn(() => {
    const colour = sharp.toVar("smeared");
    If(share.greaterThan(0), () => {
      const own = moveAt(position).toVar("ownMove");
      const pixels = length(own.mul(size)).toVar("ownPixels");
      If(pixels.greaterThan(STILL_PIXELS), () => {
        const along = own.mul(min(1, size.y.mul(LONGEST_SMEAR).div(pixels))).toVar("smearAlong");
        const nearness = nearnessAt(position).toVar("ownNearness");
        const sum = vec4(colour, 1).toVar("smearSum");
        for (let tap = 0; tap < SMEAR_TAPS; tap++) {
          const at = position.add(along.mul(noise.add(tap).div(SMEAR_TAPS).sub(0.5))).toVar();
          const moves = smoothstep(MOVES_FROM, MOVES_FULL, length(moveAt(at).mul(size)).div(pixels));
          const behind = step(nearnessAt(at).mul(BEHIND_PIXEL), nearness);
          sum.addAssign(vec4(scene.sample(at).rgb, 1).mul(mix(moves, 1, behind)));
        }
        colour.assign(mix(colour, sum.rgb.div(sum.a), smoothstep(STILL_PIXELS, MOVING_PIXELS, pixels)));
      });
    });
    return colour;
  })();
}
