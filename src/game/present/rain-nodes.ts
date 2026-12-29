import * as THREE from "three";
import { abs, attribute, cameraProjectionMatrix, cameraViewMatrix, clamp, cross, dot, float, floor, Fn, fract, ivec2, length, max, normalize, positionGeometry, reference, select, sin, smoothstep, sqrt, step, texture, varying, vec2, vec3, vec4 } from "three/tsl";
import { NodeMaterial } from "three/webgpu";
import { COVER_REACH } from "./rain-cover.ts";
import { DROP_ATTRIBUTE, RAIN, RAIN_PORT } from "./rain.ts";

/** The rain's WebGPU form (`rain.ts`): the same drops as nodes, reading that material's uniforms. */
function rainMaterial(source: THREE.ShaderMaterial): NodeMaterial {
  const { uEye, uMiddle, uFallen, uStreak, uDrifted, uTrail, uFlakes, uView, uSky, uLamp, uBeamAt, uBeamAlong, uCoverRect, uCover } = source.uniforms;
  const picture: unknown = uCover?.value;
  if (!(picture instanceof THREE.DataTexture)) throw new Error("rain without the city's roofs");
  const view = reference("value", "vec4", uView);
  const middle = reference("value", "vec3", uMiddle);
  const beamAt = reference("value", "vec4", uBeamAt);
  const rect = reference("value", "vec4", uCoverRect);
  const drop = attribute(DROP_ATTRIBUTE, "vec4");
  const flakes = reference("value", "vec2", uFlakes);
  const shape = varying(vec3(0), "vRainShape");
  const light = varying(vec3(0), "vRainLight");

  const material = new NodeMaterial();
  material.name = source.name;
  material.transparent = source.transparent;
  material.depthWrite = source.depthWrite;
  material.blending = source.blending;
  material.side = source.side;
  material.forceSinglePass = source.forceSinglePass;
  material.vertexNode = Fn(() => {
    const flake = fract(drop.x.mul(RAIN.draw[0]).add(drop.z.mul(RAIN.draw[1]))).lessThan(flakes.x).toVar();
    const splash = drop.w.lessThan(0).and(flake.not()).toVar();
    const sway = sin(view.x.mul(RAIN.sway[1]).add(drop.y).mul(2 * Math.PI)).mul(RAIN.sway[0] / RAIN.flakeBox[0]);
    const carried = select(flake, reference("value", "vec3", uDrifted).add(vec3(sway, 0, 0)), reference("value", "vec3", uFallen));
    const turn = view.x.mul(RAIN.splashHz).add(drop.y).toVar();
    const age = fract(turn).toVar();
    const box = select(splash, vec3(...RAIN.splashBox), select(flake, vec3(...RAIN.flakeBox), vec3(...RAIN.box))).toVar();
    const hop = floor(turn);
    const start = select(splash, vec3(drop.x.add(hop.mul(RAIN.hop[0])), 0, drop.z.add(hop.mul(RAIN.hop[1]))), drop.xyz.add(carried));
    const low = middle.sub(box.mul(0.5)).toVar();
    const lattice = low.add(box.mul(fract(start.sub(low.div(box))))).toVar();
    const { width, height } = picture.image;
    const cell = ivec2(clamp(floor(lattice.xz.sub(rect.xy).mul(rect.z)), vec2(0), vec2(width - 1, height - 1)));
    const cover = texture(picture).load(cell).toVar();
    const roof = cover.x.mul(COVER_REACH).toVar();
    const at = vec3(lattice.x, select(splash, roof.add(RAIN.lift), lattice.y), lattice.z).toVar();
    const off = at.sub(reference("value", "vec3", uEye)).toVar();
    const far = length(off).toVar();
    const wide = select(splash, age.mul(RAIN.splash[1]).add(RAIN.splash[0]), max(select(flake, float(RAIN.flake), float(RAIN.halfWidth)), far.mul(view.z))).toVar();
    const along = select(splash, vec3(0, wide, 0), select(flake, reference("value", "vec3", uTrail).negate(), reference("value", "vec3", uStreak).mul(drop.w.negate()))).toVar();
    const side = normalize(cross(along, off).add(vec3(1e-6, 0, 0)));
    const isGone = at.y.lessThan(roof).or(at.y.lessThan(0)).or(far.lessThan(view.y));
    const beam = at.sub(beamAt.xyz).toVar();
    const reach = dot(beam, beam).add(0.01).toVar();
    const lit = beamAt.w.mul(smoothstep(RAIN.beam[0], RAIN.beam[1], dot(beam, reference("value", "vec3", uBeamAlong)).div(sqrt(reach)))).div(reach.mul(RAIN.beam[2]).add(1));
    const lamp = cover.y.mul(smoothstep(RAIN.lampTop[0], RAIN.lampTop[0] + RAIN.lampTop[1], at.y).oneMinus());
    const share = select(splash, age.oneMinus().mul(RAIN.shine[1]), select(flake, flakes.y, float(RAIN.shine[0] * RAIN.halfWidth)).div(wide)).mul(smoothstep(RAIN.fade[0], RAIN.fade[1], length(at.xz.sub(middle.xz)).div(box.x)).oneMinus());
    light.assign(reference("value", "color", uSky).rgb.add(reference("value", "color", uLamp).rgb.mul(lamp)).add(vec3(lit)).mul(share));
    shape.assign(vec3(positionGeometry.xy, select(splash, age, -1)));
    const corner = at.add(side.mul(positionGeometry.x.mul(wide))).add(along.mul(positionGeometry.y));
    return select(isGone, vec4(0, 0, 2, 1), cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(corner, 1)));
  })();
  const streak = shape.x.mul(shape.x).oneMinus().mul(shape.y.mul(4)).mul(shape.y.oneMinus());
  const ring = smoothstep(0, RAIN.ring[1], abs(length(vec2(shape.x, shape.y)).sub(RAIN.ring[0]))).oneMinus();
  material.colorNode = vec4(light, select(step(0, shape.z).greaterThan(0), ring, streak));
  return material;
}

/** Gives the rain its node graph; called when the WebGPU path boots. */
export function provideRainNodes(): void {
  RAIN_PORT.provide(rainMaterial);
}
