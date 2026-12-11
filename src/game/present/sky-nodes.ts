import * as THREE from "three";
import { acos, asin, atan, abs, cameraProjectionMatrix, cameraViewMatrix, clamp, dFdx, dFdy, dot, float, floor, Fn, fract, fwidth, If, ivec2, length, max, mix, normalize, positionGeometry, pow, reference, select, sin, smoothstep, sqrt, step, texture, uint, uvec2, vec2, vec3, vec4, vertexStage } from "three/tsl";
import { NodeMaterial, NodeMaterialObserver, type Node, type TextureNode } from "three/webgpu";
import { BACKDROP_NODE_PATCH, FAR_DEPTH as BACKDROP_FAR_DEPTH } from "./sky-backdrop.ts";
import { FAR_DEPTH, MID_ELEVATION, SKY_DOME_NAME, SKY_DOME_PORT } from "./sky-dome.ts";
import { CLOUD_DRIFT, CLOUD_SCALE, STAR_CELLS, SUN_DISC, SUN_GLOW, SUN_RADIUS } from "./sky-procedural.ts";

const TURN = 2 * Math.PI;
/** The picture's row is kept this far (of its height) from either edge, so the wrap never samples past the strip. */
const STRIP_MARGIN = 0.0005;
/** The sun disc's limb darkening exponents per channel (Neckel 1996). */
const LIMB = [0.397, 0.503, 0.652] as const;
/** The noise's hash: PCG's multiplier, increment and output multiplier, and the offset that keeps a floored negative coordinate unsigned. */
const PCG = { multiplier: 747796405, increment: 2891336453, output: 277803737, offset: 32768 } as const;
/** 2^24: the hash's top 24 bits as a unit float. */
const UNIT_24 = 1 / 16777216;
/** The star field: a cell is a star when its hash passes this, within this radius of the cell's middle; it twinkles at a rate set by the hash. */
const STAR = { threshold: 0.995, radius: 0.25, baseRate: 2, rateSpread: 4, hashShare: 131, rateHash: 97 } as const;

/** The vertex stage of a sky drawn at infinity: the camera's rotation only, on the far plane at `farDepth` of w. */
function atInfinity(farDepth: number): Node<"vec4"> {
  const turned = cameraViewMatrix.mul(vec4(positionGeometry, 0)).xyz;
  const clip = cameraProjectionMatrix.mul(vec4(turned, 1));
  return vec4(clip.x, clip.y, clip.w.mul(farDepth), clip.w);
}

/** PCG's integer hash, the same bits on every GPU. */
const pcgHash = Fn(([input]: [Node<"uint">]) => {
  const v = input.mul(uint(PCG.multiplier)).add(uint(PCG.increment));
  const w = v.shiftRight(v.shiftRight(uint(28)).add(uint(4))).bitXor(v).mul(uint(PCG.output));
  return w.shiftRight(uint(22)).bitXor(w);
});

const hash12 = Fn(([p]: [Node<"vec2">]) => {
  const cell = uvec2(ivec2(floor(p)).add(PCG.offset));
  return pcgHash(cell.x.add(pcgHash(cell.y))).shiftRight(uint(8)).toFloat().mul(UNIT_24);
});

const valueNoise = Fn(([p]: [Node<"vec2">]) => {
  const whole = floor(p);
  const part = fract(p);
  const eased = part.mul(part).mul(part).mul(part.mul(part.mul(6).sub(15)).add(10));
  const bottom = mix(hash12(whole), hash12(whole.add(vec2(1, 0))), eased.x);
  const top = mix(hash12(whole.add(vec2(0, 1))), hash12(whole.add(vec2(1, 1))), eased.x);
  return mix(bottom, top, eased.y);
});

/** Four octaves of value noise, each at twice the frequency and half the amplitude. */
const fbm4 = Fn(([start]: [Node<"vec2">]) => {
  let p = start;
  let sum: Node<"float"> = float(0);
  let amplitude = 0.5;
  for (let octave = 0; octave < 4; octave++) {
    sum = sum.add(valueNoise(p).mul(amplitude));
    p = p.mul(2.03).add(17);
    amplitude *= 0.5;
  }
  return sum;
});

/** The sun or moon disc with limb darkening, edged by the screen derivative of its angle. */
const sunDisc = Fn(([direction, sunDirection]: [Node<"vec3">, Node<"vec3">]) => {
  const angle = acos(clamp(dot(direction, sunDirection), -1, 1));
  const pixel = max(fwidth(angle), 1e-5);
  const edge = smoothstep(float(SUN_RADIUS).sub(pixel), pixel.add(SUN_RADIUS), angle).oneMinus();
  const radius = clamp(angle.div(SUN_RADIUS), 0, 1);
  return pow(vec3(sqrt(max(radius.mul(radius).oneMinus(), 0))), vec3(...LIMB)).mul(edge);
});

/** The material's uniforms as nodes: each reads the `ShaderMaterial`'s own value when three renders an object with it, so the dome's setters stay what they were. */
function uniformsOf(source: THREE.ShaderMaterial) {
  const slot = (name: string): object => {
    const uniform: unknown = source.uniforms[name];
    if (typeof uniform !== "object" || uniform === null) throw new Error(`the sky material has no uniform ${name}`);
    return uniform;
  };
  const number = (name: string) => reference("value", "float", slot(name));
  const colour = (name: string) => reference("value", "color", slot(name));
  const direction = (name: string) => reference("value", "vec3", slot(name));
  return {
    textured: number("uTextured"),
    procedural: number("uProcedural"),
    haze: colour("haze"),
    horizon: colour("horizonColor"),
    mid: colour("midColor"),
    zenith: colour("zenith"),
    north: number("uNorth"),
    horizonV: number("horizonV"),
    vPerRad: number("vPerRad"),
    topEl: number("topEl"),
    zenithEl: number("zenithEl"),
    hazeTop: number("hazeTop"),
    cover: number("uCover"),
    sun: direction("uSunDir"),
    time: number("uTime"),
    cloudLit: colour("uCloudLit"),
    cloudShade: colour("uCloudShade"),
    discTint: direction("uDiscTint"),
    stars: number("uStars"),
  };
}

type SkyUniforms = ReturnType<typeof uniformsOf>;

/** The plain gradient: horizon to mid to zenith by elevation. */
function gradient(u: SkyUniforms, el: Node<"float">): Node<"vec3"> {
  return mix(mix(u.horizon, u.mid, smoothstep(0, MID_ELEVATION, el)), u.zenith, smoothstep(MID_ELEVATION, u.zenithEl, el));
}

/** The procedural sky: the gradient, the sun's glow lobes, clouds from a plane over the eye, the disc, and stars at night. */
function proceduralSky(u: SkyUniforms, d: Node<"vec3">, el: Node<"float">): Node<"vec3"> {
  const mu = max(dot(d, u.sun), 0);
  const glow = u.discTint.mul(pow(mu, 8).mul(0.25).add(pow(mu, 64).mul(0.6))).mul(SUN_GLOW);
  const sky = gradient(u, el).add(glow).toVar("skyColour");
  const cloud = float(0).toVar("cloud");
  If(d.y.greaterThan(0), () => {
    const plane = d.xz.div(d.y.add(0.08)).mul(CLOUD_SCALE).add(u.time.mul(vec2(...CLOUD_DRIFT)));
    const density = fbm4(plane);
    const start = mix(0.78, 0.38, u.cover);
    cloud.assign(smoothstep(start, start.add(0.22), density).mul(smoothstep(0, 0.12, d.y)));
    const body = mix(u.cloudLit, u.cloudShade, smoothstep(start.add(0.12), start.add(0.5), density)).add(u.discTint.mul(pow(mu, 8)).mul(0.25));
    sky.assign(mix(sky, body, cloud));
  });
  sky.assign(mix(sky, u.discTint.mul(SUN_DISC), sunDisc(d, u.sun).mul(cloud.oneMinus())));
  If(u.stars.greaterThan(0), () => {
    const cell = floor(d.mul(STAR_CELLS));
    const inside = fract(d.mul(STAR_CELLS)).sub(0.5);
    const hash = hash12(cell.xy.add(cell.z.mul(STAR.hashShare)));
    const twinkle = sin(u.time.mul(fract(hash.mul(STAR.rateHash)).mul(STAR.rateSpread).add(STAR.baseRate))).mul(0.4).add(0.6);
    const star = step(STAR.threshold, hash).mul(smoothstep(0, STAR.radius, length(inside)).oneMinus()).mul(twinkle);
    sky.addAssign(vec3(star).mul(smoothstep(0.02, 0.2, d.y)).mul(cloud.oneMinus()).mul(u.stars));
  });
  return sky;
}

/** The dome's picture: the strip sampled by bearing and elevation, with gradients from whichever of u and u + 1/2 has no seam, faded into the zenith colour at the strip's top. */
function strip(u: SkyUniforms, map: TextureNode, d: Node<"vec3">, el: Node<"float">): Node<"vec3"> {
  const bearing = atan(d.x, d.z.negate()).div(TURN).add(u.north);
  const at = vec2(fract(bearing), clamp(u.horizonV.add(el.mul(u.vPerRad)), STRIP_MARGIN, 1 - STRIP_MARGIN));
  const shifted = fract(bearing.add(0.5));
  const slope = (own: Node<"float">, other: Node<"float">) => select(abs(own).lessThan(abs(other)), own, other);
  const across = vec2(slope(dFdx(at.x), dFdx(shifted)), dFdx(at.y));
  const down = vec2(slope(dFdy(at.x), dFdy(shifted)), dFdy(at.y));
  const picture = map.sample(at).grad(across, down).rgb;
  return mix(picture, u.zenith, smoothstep(u.topEl.sub(0.18), u.topEl, el));
}

/** The sky dome's node material: the GLSL's sky as nodes, on the far plane, writing no depth. */
function skyDomeMaterial(source: THREE.ShaderMaterial): NodeMaterial {
  const u = uniformsOf(source);
  const placeholder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  placeholder.minFilter = THREE.LinearFilter;
  placeholder.magFilter = THREE.LinearFilter;
  placeholder.needsUpdate = true;
  const map = texture(placeholder);
  map.onRenderUpdate(() => {
    const held: unknown = source.uniforms.map?.value;
    const wanted = held instanceof THREE.Texture ? held : placeholder;
    if (map.value !== wanted) map.value = wanted;
  });
  const fragment = Fn(() => {
    const d = normalize(vertexStage(positionGeometry));
    const el = asin(clamp(d.y, -1, 1));
    const sky = vec3(0).toVar();
    If(u.procedural.greaterThan(0.5), () => {
      sky.assign(proceduralSky(u, d, el));
    })
      .ElseIf(u.textured.greaterThan(0.5), () => {
        sky.assign(strip(u, map, d, el));
      })
      .Else(() => {
        sky.assign(gradient(u, el));
      });
    return vec4(mix(u.haze, sky, smoothstep(0, u.hazeTop, el)), 1);
  });
  const material = new NodeMaterial();
  material.name = SKY_DOME_NAME;
  material.vertexNode = atInfinity(FAR_DEPTH);
  // The colour, not the whole fragment: only the colour path writes the scene pass's velocity target.
  material.colorNode = fragment();
  material.toneMapped = false;
  material.depthWrite = false;
  material.side = source.side;
  material.fog = false;
  // three builds the observer from the GLSL source, which holds no node, so without this a draw is never refreshed and the uniforms above freeze at their first values.
  material.setupObserver = (builder) => Object.assign(new NodeMaterialObserver(builder), { hasNode: true });
  return material;
}

/** Gives the sky dome and the backdrop their node forms; called when the WebGPU path boots. */
export function provideSkyNodes(): void {
  SKY_DOME_PORT.provide(skyDomeMaterial);
  BACKDROP_NODE_PATCH.provide((node) => {
    node.vertexNode = atInfinity(BACKDROP_FAR_DEPTH);
  });
}
