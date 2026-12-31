import type * as THREE from "three";
import { clamp, cos, dot, Fn, fract, If, ivec2, length, max, mix, renderOutput, screenCoordinate, screenSize, sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode, UniformNode } from "three/webgpu";
import { BloomChain } from "./bloom-nodes.ts";
import { BLUE_NOISE, BLUE_NOISE_SIZE } from "./blue-noise.ts";
import { BOOST_ZOOM_FULL_RADIUS } from "./boost-zoom.ts";
import { POST_LOOK } from "./engine-post.ts";
import type { PostDrive, PostKind } from "./gpu-frame.ts";
import { motionBlurred, type SceneMotion } from "./motion-blur.ts";
import { SENSES_REACH, SENSES_TAPS, SENSES_TURN } from "./senses-look.ts";

/** The luminance weights of the GLSL composite (Rec. 709). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** The blue noise's 8-bit step: half of it lifts the table's values to their texel centres. */
const NOISE_HALF_STEP = 0.5 / 255;
/** The chromatic punch moves the red and blue taps this far (UV) at full strength, from the screen centre. */
const PUNCH_SHIFT = 0.02;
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

/** What the chain is built from: the frame's colour (upscaled or not), the render-resolution scene to take bloom and the boost's taps from, the strengths, and the scene's motion where the picture is smeared by it. */
type PostInputs = { colour: Node<"vec4">; scene: TextureNode; kind: Exclude<PostKind, "none">; drive: PostDrive; motion?: SceneMotion | null };

/** The composite's strengths as float nodes, one for each number `PostFX.render` writes into `drive`. */
type PostStrengths = Record<"bloom" | "vignette" | "saturation" | "contrast" | "grade" | "grain" | "flash" | "punch" | "radial" | "senses" | "letterbox" | "phase", UniformNode<"float">>;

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
    senses: driven(() => drive.senses),
    letterbox: driven(() => drive.letterbox),
    phase: driven(() => drive.phase),
  };
}

/** The composite as TSL: radial blur and the senses' softness (high), chromatic punch, bloom, flash, the renderer's tone mapping and sRGB, the grade, the vignette, letterbox and blue-noise grain. Returns the display-space frame. */
export function composeFrame({ colour, scene, kind, drive, motion = null }: PostInputs, toneMapping: THREE.ToneMapping, outputColorSpace: string): { output: Node<"vec4">; dispose(): void } {
  const bloom = new BloomChain(scene, kind);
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
    if (POST_LOOK.zoomTaps[kind] > 0) {
      If(strengths.senses.greaterThan(0), () => {
        const reach = vec2(screenSize.y.div(screenSize.x), 1).mul(strengths.senses.mul(SENSES_REACH));
        const sum = hdr.toVar("softSum");
        for (let tap = 0; tap < SENSES_TAPS; tap++) {
          const turn = noise.mul(2 * Math.PI).add(tap * SENSES_TURN);
          sum.addAssign(scene.sample(position.add(reach.mul(Math.sqrt((tap + 0.5) / SENSES_TAPS)).mul(vec2(cos(turn), sin(turn))))).rgb);
        }
        hdr.assign(sum.div(SENSES_TAPS + 1));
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
    const lit = hdr.add(bloom.rgb.mul(strengths.bloom)).mul(strengths.flash.add(1));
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
  return { output: frame(), dispose: () => bloom.dispose() };
}
