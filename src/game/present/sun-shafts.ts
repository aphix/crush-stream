import * as THREE from "three";
import { abs, exp, float, Fn, If, length, Loop, max, min, smoothstep, texture, textureSize, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { RTTNode, type Node, type TextureNode } from "three/webgpu";
import { asNode } from "../vehicle/car-look-stack.ts";
import type { PostDrive } from "./gpu-frame.ts";
import { screenNoise } from "./screen-noise.ts";
import { shaftStrength } from "./shaft-strength.ts";

/** The haze is marched at this share of the canvas per side, in this many steps. */
const MARCH_SCALE = 0.5;
const MARCH_STEPS = 24;
/** The share of the light a metre of lit haze sends on. */
const HAZE_PER_METRE = 0.0165;
/** How far the haze throws light forward (Henyey and Greenstein's g): at 0.6 it is a fifth as bright 40 degrees off the sun, a twentieth abeam. */
const FORWARD = 0.6;
/** The shadow map ends at its box: the haze fades from this share of the way to its edge. */
const EDGE_FROM = 0.65;
/** Two marched pixels are of one surface when the nearer is this share as far as the other, or more. */
const SAME_FROM = 0.7;
const SAME_FULL = 0.95;
/** Kept in the denominators, where the sky's nearness is 0. */
const TINY = 1e-6;

/** The scene's sun: the one light that casts a shadow over the whole course. */
function sunOf(scene: THREE.Scene): THREE.DirectionalLight {
  let sun: THREE.DirectionalLight | null = null;
  scene.traverse((object) => {
    if (object instanceof THREE.DirectionalLight && object.castShadow) sun = object;
  });
  if (sun === null) throw new Error("the scene has no sun to draw shafts of");
  return sun;
}

/** A shadow map to build the march's shader round before the sun's own is made: a shader keeps the kind of texture it was built with. */
function emptyShadowMap(): THREE.RenderTarget {
  const depthTexture = new THREE.DepthTexture(1, 1);
  depthTexture.compareFunction = THREE.LessEqualCompare;
  depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
  return new THREE.RenderTarget(1, 1, { depthTexture });
}

/** Light in the haze between buildings when the sun is low: marched through the sun's shadow map from the eye to what each pixel shows, as far as the map reaches. */
export class SunShafts {
  private readonly sun: THREE.DirectionalLight;
  private readonly camera: THREE.Camera;
  private readonly depth: TextureNode;
  private readonly drive: PostDrive;
  private readonly empty = emptyShadowMap();
  private readonly shadowMap = texture(this.empty.depthTexture!);
  /** From the picture's clip space to the shadow map's, whose light all falls along its z: a straight line stays one. */
  private readonly clipToShadow = uniform(new THREE.Matrix4());
  private readonly eye = uniform(new THREE.Vector3());
  /** The shadow box's sides (m). */
  private readonly box = uniform(new THREE.Vector3());
  private readonly light = uniform(new THREE.Color(0, 0, 0));
  private readonly marched: RTTNode;

  /** `depth`: the scene pass's, drawn by `camera`. */
  constructor(scene: THREE.Scene, camera: THREE.Camera, depth: TextureNode, drive: PostDrive) {
    this.sun = sunOf(scene);
    this.camera = camera;
    this.depth = depth;
    this.drive = drive;
    this.clipToShadow.onRenderUpdate(() => this.clipToShadow.value.multiplyMatrices(this.sun.shadow.matrix, camera.matrixWorld).multiply(camera.projectionMatrixInverse));
    this.eye.onRenderUpdate(() => this.eye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.sun.shadow.matrix));
    this.box.onRenderUpdate(() => {
      const { left, right, bottom, top, near, far } = this.sun.shadow.camera;
      return this.box.value.set(right - left, top - bottom, far - near);
    });
    this.marched = new RTTNode(this.march(), null, null, { resolutionScale: MARCH_SCALE, depthBuffer: false, format: THREE.RGFormat });
    this.marched.renderTarget!.texture.name = "sun shafts";
  }

  /** Before each frame: the light in the haze now, and no march where there is none. */
  follow(): void {
    const { sun, drive } = this;
    this.shadowMap.value = sun.shadow.map?.depthTexture ?? this.empty.depthTexture!;
    const strength = shaftStrength(sun, this.camera.matrixWorld) * drive.shafts;
    this.marched.autoUpdate = strength > 0;
    this.light.value.copy(sun.color).multiplyScalar(sun.intensity * strength);
  }

  /** The light the haze adds at `position` of the picture. */
  over(position: Node<"vec2">): Node<"vec3"> {
    return Fn(() => {
      const amount = float(0).toVar("shaftAmount");
      If(this.light.r.greaterThan(0), () => {
        amount.assign(this.smoothed(position));
      });
      return asNode(this.light, "vec3").mul(amount);
    })();
  }

  dispose(): void {
    this.marched.dispose();
    this.empty.dispose();
  }

  /** The marched light at `position` from the nine pixels round it, those of the surface that stands there counting most. */
  private smoothed(position: Node<"vec2">): Node<"float"> {
    const pixel = vec2(1).div(vec2(asNode(textureSize(this.marched), "vec2")));
    const nearness = this.depth.sample(position).r.oneMinus();
    const sum = vec2(0).toVar("shaftSum");
    for (let row = -1; row <= 1; row++) {
      for (let column = -1; column <= 1; column++) {
        const there = this.marched.sample(position.add(pixel.mul(vec2(column, row)))).toVar();
        const alike = min(there.g, nearness).add(TINY).div(max(there.g, nearness).add(TINY));
        const weight = smoothstep(SAME_FROM, SAME_FULL, alike).add(TINY);
        sum.addAssign(vec2(there.r, 1).mul(weight));
      }
    }
    return sum.x.div(sum.y);
  }

  /** What the march writes for a pixel: how much light the haze before it sends to the eye (r), and one minus its depth (g). */
  private march(): Node<"vec4"> {
    return Fn(() => {
      const position = uv();
      const depth = this.depth.sample(position).r.toVar("shaftDepth");
      const seen = this.clipToShadow.mul(vec4(position.x.mul(2).sub(1), position.y.mul(-2).add(1), depth, 1));
      const ray = seen.xyz.div(seen.w).sub(this.eye).toVar("shaftRay");
      const span = this.spanInBox(ray).toVar("shaftSpan");
      const lit = this.litShare(ray, span).toVar("shaftLit");
      const metres = vec3(ray).mul(this.box);
      const far = length(metres);
      const towardSun = metres.z.negate().div(far);
      const glow = float((1 - FORWARD) ** 2).div(towardSun.mul(-2 * FORWARD).add(1 + FORWARD ** 2));
      const haze = exp(lit.mul(far).mul(span.y.sub(span.x)).mul(-HAZE_PER_METRE)).oneMinus();
      return vec4(haze.mul(glow.pow(1.5)), depth.oneMinus(), 0, 1);
    })();
  }

  /** From where to where (shares of `ray`) the way from the eye runs inside the shadow box; both the same where it misses it. */
  private spanInBox(ray: Node<"vec3">): Node<"vec2"> {
    const toLow = this.eye.negate().div(ray);
    const toHigh = vec3(1).sub(this.eye).div(ray);
    const enters = min(toLow, toHigh);
    const leaves = max(toLow, toHigh);
    const from = max(max(enters.x, enters.y), max(enters.z, 0));
    const to = min(min(leaves.x, leaves.y), min(leaves.z, 1));
    return vec2(from, max(from, to));
  }

  /** The share of `span` of `ray` the sun reaches, fading toward the box's edge. */
  private litShare(ray: Node<"vec3">, span: Node<"vec2">): Node<"float"> {
    const phase = uniform(0).onRenderUpdate(() => this.drive.phase);
    const step = span.y.sub(span.x).div(MARCH_STEPS).toVar("shaftStep");
    const start = screenNoise(phase).mul(step).add(span.x).toVar("shaftStart");
    const lit = float(0).toVar("shaftLitSum");
    If(step.greaterThan(0), () => {
      Loop(MARCH_STEPS, ({ i }) => {
        const at = ray.mul(step.mul(float(i)).add(start)).add(this.eye).toVar("shaftAt");
        const fromMiddle = abs(at.xy.sub(0.5)).mul(2);
        const fade = smoothstep(EDGE_FROM, 1, max(fromMiddle.x, fromMiddle.y)).oneMinus();
        lit.addAssign(fade.mul(asNode(this.shadowMap.sample(vec2(at.x, at.y.oneMinus())).compare(at.z), "float")));
      });
    });
    return lit.div(MARCH_STEPS);
  }
}
