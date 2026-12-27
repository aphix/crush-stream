import type * as THREE from "three";
import { clamp, dot, Fn, fract, If, ivec2, length, max, min, mix, renderOutput, screenCoordinate, smoothstep, step, texture, uniform, uv, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode, UniformNode } from "three/webgpu";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { BLUE_NOISE, BLUE_NOISE_SIZE } from "./blue-noise.ts";
import { BOOST_ZOOM_FULL_RADIUS } from "./boost-zoom.ts";
import { POST_LOOK } from "./engine-post.ts";
import type { PostDrive, PostKind } from "./gpu-frame.ts";
import { motionBlurred, type SceneMotion } from "./motion-blur.ts";
import { sunFlare, type SunSeen } from "./sun-flare.ts";

/** The luminance weights of the GLSL composite (Rec. 709). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** The blue noise's 8-bit step: half of it lifts the table's values to their texel centres. */
const NOISE_HALF_STEP = 0.5 / 255;
/** The chromatic punch moves the red and blue taps this far (UV) at full strength, from the screen centre. */
const PUNCH_SHIFT = 0.02;
/** The brightest a bloom tap may be: one firefly cannot light the chain. */
const BLOOM_TAP_CAP = 24;
/** The bloom prefilter's knee, as a share of its threshold. */
const BLOOM_KNEE = 0.1;
/** The grade's warm highlights and cool shadows (display space), blended by luminance between `GRADE_MID_LOW` and `GRADE_MID_HIGH`. */
const GRADE_COOL = [0.96, 0.99, 1.05] as const;
const GRADE_WARM = [1.04, 1.0, 0.95] as const;
const GRADE_MID_LOW = 0.15;
const GRADE_MID_HIGH = 0.7;
/** The letterbox bars' half height at full strength, as a share of the picture: 2.39:1. */
const LETTERBOX_HALF = 0.128;

/** A float node that reads `read()` whenever three renders an object with it: the pipeline's strengths are written by `PostFX.render` into plain numbers. */
function driven(read: () => number): UniformNode<"float"> {
  return uniform(0).onRenderUpdate(read);
}

/** The bloom prefilter of the GLSL chain: taps capped, then everything over the threshold through a soft knee on the brightest channel. */
const prefilter = Fn(({ input, threshold }: { input: Node<"vec4">; threshold: Node<"float"> }) => {
  const tap = min(input.rgb, BLOOM_TAP_CAP);
  const brightest = max(tap.r, max(tap.g, tap.b));
  const knee = threshold.mul(BLOOM_KNEE);
  const soft = clamp(brightest.sub(threshold).add(knee), 0, knee.mul(2));
  const smooth = soft.mul(soft).div(knee.mul(4).add(1e-4));
  return vec4(tap.mul(max(smooth, brightest.sub(threshold)).div(max(brightest, 1e-4))), 1);
});

/** What the chain is built from: the frame's colour (upscaled or not), the render-resolution scene to take bloom and the boost's taps from, the strengths, and where they are asked for, the scene's motion to smear the picture by and the sun to flare in the lens. */
type PostInputs = { colour: Node<"vec4">; scene: TextureNode; kind: Exclude<PostKind, "none">; drive: PostDrive; motion?: SceneMotion | null; flared?: SunSeen | null };

/** The composite's strengths as float nodes, one for each number `PostFX.render` writes into `drive`. */
type PostStrengths = Record<"bloom" | "vignette" | "saturation" | "contrast" | "grade" | "grain" | "flash" | "punch" | "radial" | "letterbox" | "phase", UniformNode<"float">>;

/** The strengths of `drive` as nodes that read it whenever the pipeline renders. */
export function postStrengths(drive: PostDrive): PostStrengths {
  return {
    bloom: driven(() => drive.bloom),
    vignette: driven(() => drive.vignette),
    saturation: driven(() => drive.saturation),
    contrast: driven(() => drive.contrast),
    grade: driven(() => drive.grade),
    grain: driven(() => drive.grain),
    flash: driven(() => drive.flash),
    punch: driven(() => drive.punch),
    radial: driven(() => drive.radial),
    letterbox: driven(() => drive.letterbox),
    phase: driven(() => drive.phase),
  };
}

/** The composite as TSL: radial blur (high), chromatic punch, bloom, flash, the renderer's tone mapping and sRGB, the grade, the vignette, letterbox and blue-noise grain. Returns the display-space frame. */
export function composeFrame({ colour, scene, kind, drive, motion = null, flared = null }: PostInputs, toneMapping: THREE.ToneMapping, outputColorSpace: string): { output: Node<"vec4">; dispose(): void } {
  const bloomNode = bloom(scene, 1, 0, POST_LOOK.threshold);
  bloomNode.highPassFn = prefilter;
  bloomNode.setResolutionScale(POST_LOOK.firstMipShare[kind]);
  const strengths = postStrengths(drive);
  const center = uniform(drive.center);
  const position = uv();
  const noiseTable = texture(BLUE_NOISE);
  const grid = ivec2(screenCoordinate.xy.floor().mod(BLUE_NOISE_SIZE));
  const noise = fract(noiseTable.load(grid).r.add(NOISE_HALF_STEP).add(strengths.phase));

  // A smeared picture has its boost in the smear (`shutterShare`): the zoom would smear the followed car too.
  const taps = motion === null ? POST_LOOK.zoomTaps[kind] : 0;
  const frame = Fn(() => {
    const hdr = (motion === null ? colour.rgb : motionBlurred({ sharp: colour.rgb, scene, position, noise, motion, drive })).toVar("hdr");
    if (taps > 0) {
      If(strengths.radial.greaterThan(0), () => {
        const away = position.sub(center);
        const distance = length(away);
        const along = away.mul(strengths.radial.mul(smoothstep(0, BOOST_ZOOM_FULL_RADIUS, distance)).div(max(distance, 1e-4).mul(taps)));
        const sum = hdr.toVar("zoomSum");
        for (let tap = 1; tap < taps; tap++) sum.addAssign(scene.sample(position.sub(along.mul(noise.negate().add(tap)))).rgb);
        hdr.assign(sum.div(taps));
      });
    }
    If(strengths.punch.greaterThan(0.001), () => {
      const shift = position.sub(0.5).mul(strengths.punch).mul(PUNCH_SHIFT);
      const red = scene.sample(position.add(shift)).r;
      const blue = scene.sample(position.sub(shift)).b;
      if (motion === null) {
        hdr.r.assign(red);
        hdr.b.assign(blue);
        return;
      }
      // The scene's own red and blue are sharp: beside a smeared green they would fringe all that moves.
      const still = scene.sample(position);
      hdr.r.assign(max(hdr.r.add(red).sub(still.r), 0));
      hdr.b.assign(max(hdr.b.add(blue).sub(still.b), 0));
    });
    if (flared !== null) hdr.addAssign(sunFlare(flared, scene, position, drive));
    const lit = hdr.add(bloomNode.rgb.mul(strengths.bloom)).mul(strengths.flash.add(1));
    const display = renderOutput(vec4(lit, 1), toneMapping, outputColorSpace).rgb;
    const luma = dot(display, vec3(...LUMA));
    const saturated = mix(vec3(luma), display, strengths.saturation);
    const tint = mix(vec3(...GRADE_COOL), vec3(...GRADE_WARM), smoothstep(GRADE_MID_LOW, GRADE_MID_HIGH, luma));
    const graded = clamp(saturated.mul(mix(vec3(1), tint, strengths.grade)), 0, 1);
    const curved = mix(graded, graded.mul(graded).mul(vec3(3).sub(graded.mul(2))), strengths.contrast);
    const fromCentre = position.sub(0.5);
    const vignette = clamp(dot(fromCentre, fromCentre).mul(strengths.vignette.add(strengths.punch.mul(0.9))).oneMinus(), 0, 1);
    const bars = step(strengths.letterbox.mul(-LETTERBOX_HALF).add(0.5), fromCentre.y.abs()).oneMinus();
    return vec4(curved.mul(vignette).mul(bars).add(noise.sub(0.5).mul(strengths.grain)), 1);
  });
  return { output: frame(), dispose: () => bloomNode.dispose() };
}
