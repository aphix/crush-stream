import type * as THREE from "three";
import { clamp, float, Fn, If, int, length, Loop, min, mix, smoothstep, step, textureSize, vec2, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import type { PostDrive } from "./gpu-frame.ts";
import { shutterShare } from "./shutter.ts";

/** The longest smear, as a share of the picture's height: past it the taps show as rows of ghosts. */
const LONGEST_SMEAR = 0.05;
/** A pixel that moves less than the first many pixels while the shutter is open stays sharp, one that moves the second many is smeared in full: the followed car's own sway is under it. */
const STILL_PIXELS = 1.5;
const MOVING_PIXELS = 4;
/** Taps along the longest smear, half to each side; a shorter one takes as many as stand as close together, and at least the fewest. */
const MOST_TAPS = 10;
const FEWEST_TAPS = 3;
/** A tap whose distance is over this many times the pixel's stands behind it, and shows through its smear. */
const BEHIND_PIXEL = 1.03;
/** Any other tap smears over the pixel only if it moves itself: not at all under the first share of the pixel's own motion, in full from the second. The followed car hardly moves, so it never does. */
const MOVES_FROM = 0.35;
const MOVES_FULL = 0.85;

/** What the scene pass keeps for the blur, at the scene's own size: `velocity` holds the motion in clip units a frame and one over the distance (`motionOutputs`), as `camera` saw them. */
export type SceneMotion = { velocity: TextureNode; camera: THREE.Camera };

type BlurInputs = { sharp: Node<"vec3">; scene: TextureNode; position: Node<"vec2">; noise: Node<"float">; motion: SceneMotion; drive: PostDrive };

/** `sharp` smeared along each pixel's own motion while the shutter is open. */
export function motionBlurred({ sharp, scene, position, noise, motion, drive }: BlurInputs): Node<"vec3"> {
  const share = shutterShare(motion.camera, drive);
  const size = vec2(asNode(textureSize(scene), "vec2"));
  // Clip units are two a picture and grow upward; the picture's own grow downward.
  const motionAt = (at: Node<"vec2">) => motion.velocity.sample(at).xyz.mul(vec3(share.mul(0.5), share.mul(-0.5), 1));
  return Fn(() => {
    const colour = sharp.toVar("smeared");
    If(share.greaterThan(0), () => {
      const own = motionAt(position).toVar("ownMove");
      const pixels = length(own.xy.mul(size)).toVar("ownPixels");
      If(pixels.greaterThan(STILL_PIXELS), () => {
        const longest = size.y.mul(LONGEST_SMEAR);
        const along = own.xy.mul(min(1, longest.div(pixels))).toVar("smearAlong");
        const taps = clamp(pixels.div(longest).mul(MOST_TAPS).ceil(), FEWEST_TAPS, MOST_TAPS).toVar("smearTaps");
        // Read once, here: a node first used in the loop is read again at every tap.
        const start = noise.toVar("smearStart");
        const sum = vec4(colour, 1).toVar("smearSum");
        Loop(int(taps), ({ i }) => {
          const at = position.add(along.mul(start.add(float(i)).div(taps).sub(0.5))).toVar("smearAt");
          const there = motionAt(at).toVar("smearThere");
          const moves = smoothstep(MOVES_FROM, MOVES_FULL, length(there.xy.mul(size)).div(pixels));
          const behind = step(there.z.mul(BEHIND_PIXEL), own.z);
          sum.addAssign(vec4(scene.sample(at).rgb, 1).mul(mix(moves, 1, behind)));
        });
        colour.assign(mix(colour, sum.rgb.div(sum.a), smoothstep(STILL_PIXELS, MOVING_PIXELS, pixels)));
      });
    });
    return colour;
  })();
}
