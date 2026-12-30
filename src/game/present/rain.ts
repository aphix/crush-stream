import * as THREE from "three";
import { mulberry32 } from "../world/placements.ts";
import type { FxTier } from "./engine-post.ts";
import type { RainCover } from "./rain-cover.ts";
import { portShader, ShaderPort } from "./shader-port.ts";

/** Drops by FX tier in the heaviest rain, splashes among them; a phone draws half. */
const DROPS: Record<FxTier, number> = { off: 400, minimal: 600, low: 1500, high: 3200, ultra: 5000 };
const PHONE_SHARE = 0.5;
/** One drop in this many is a splash on the ground. */
const SPLASH_EACH = 5;
/** Metres a second: rain falls, and a full wind carries it. */
const FALL_SPEED = 9;
export const WIND_SPEED = 7;
/** A snowflake falls this fast and goes this much slower with the wind. */
const FLAKE_FALL = 1.4;
const FLAKE_WIND = 0.6;
/** The way the wind blows (x, z). */
export const WIND_ALONG = [0.8, 0.6] as const;
/** A streak is what a drop crosses of the view in this long (s), and never longer than this (m). */
const EXPOSURE_S = 1 / 40;
const STREAK_MAX = 1.2;
/** An eye that moves faster than this (m/s) has been cut to another place. */
const CUT_SPEED = 90;
/** The splashes' clock wraps (s), so the shader's float keeps its precision. */
const CLOCK_WRAP_S = 600;
/** Nothing falls nearer the eye than this (m): in the open, among flakes (a near one is a white square), and from inside a car, whose cabin is dry. */
const NEAR = { open: 0.4, flakes: 1.2, cabin: 2.2 } as const;

/** What both shaders of the rain share. `box`, `splashBox`: the block of drops (m) that goes with the eye. */
export const RAIN = {
  box: [20, 11, 20],
  splashBox: [16, 1, 16],
  /** Flakes are hardly seen farther off, so as many fill a smaller block. */
  flakeBox: [16, 9, 16],
  /** Half a streak's width (m); a far one is widened to a pixel and dimmed to match. */
  halfWidth: 0.005,
  /** Half a snowflake's width (m), and what it sways to either side (m) and how often a second (whole times in the clock's wrap). */
  flake: 0.016,
  sway: [0.2, 0.25],
  /** The share a drop draws of these from its place: below the share of flakes it is one. */
  draw: [12.9898, 78.233],
  /** Half a splash's width when it lands and what it grows by (m); its ring's radius and softness, shares of that. */
  splash: [0.012, 0.035],
  ring: [0.5, 0.5],
  /** How far (m) over the ground it stands, clear of the sidewalk's slabs; splashes a second of one drop. */
  lift: 0.06,
  splashHz: 3.5,
  /** Where a drop's next splash falls: the steps of a sequence that fills the square evenly. */
  hop: [0.7548776662, 0.5698402909],
  /** The share of the light a streak and a splash show. */
  shine: [0.6, 0.45],
  /** A snowflake's, hanging still. */
  flakeShine: 1.1,
  /** A lamp lights the rain up to this height over the ground (m), and none of it this much higher. */
  lampTop: [4, 3],
  /** A headlamp beam's edge and middle (cosines), and how fast it thins with the square of the distance. */
  beam: [0.86, 0.97, 0.02],
  /** Drops fade out between these shares of the box from its middle. */
  fade: [0.36, 0.5],
} as const;
/** The block's middle is this far (m) in front of the eye. */
const AHEAD = 6.5;

export const RAIN_PORT = new ShaderPort("falling-rain");
/** Per drop: its place in the block (0 to 1) and its length's share, or below 0 a splash. */
export const DROP_ATTRIBUTE = "drop";

const glsl = (...values: readonly number[]): string => (values.length === 1 ? values[0]!.toFixed(6) : `vec${values.length}(${values.map((value) => value.toFixed(6)).join(", ")})`);

const VERTEX = /* glsl */ `
attribute vec4 ${DROP_ATTRIBUTE};
uniform vec3 uEye;
uniform vec3 uMiddle;
uniform vec3 uFallen;
uniform vec3 uStreak;
uniform vec3 uDrifted;
uniform vec3 uTrail;
uniform vec2 uFlakes; // the share of the drops that are flakes, and their light
uniform vec4 uView; // clock (s), nearest (m), a pixel's width at 1 m (m)
uniform vec3 uSky;
uniform vec3 uLamp;
uniform vec4 uBeamAt;
uniform vec3 uBeamAlong;
uniform vec4 uCoverRect;
uniform sampler2D uCover;
varying vec3 vShape; // across, along, a splash's age (a streak: -1)
varying vec3 vLight;
void main() {
  bool flake = fract(drop.x * ${glsl(RAIN.draw[0])} + drop.z * ${glsl(RAIN.draw[1])}) < uFlakes.x;
  bool splash = drop.w < 0.0 && !flake;
  float turn = uView.x * ${glsl(RAIN.splashHz)} + drop.y;
  float age = fract(turn);
  vec3 box = splash ? ${glsl(...RAIN.splashBox)} : flake ? ${glsl(...RAIN.flakeBox)} : ${glsl(...RAIN.box)};
  vec3 start = splash ? vec3(drop.x + floor(turn) * ${glsl(RAIN.hop[0])}, 0.0, drop.z + floor(turn) * ${glsl(RAIN.hop[1])}) : drop.xyz + (flake ? uDrifted + vec3(sin(6.2831853 * (uView.x * ${glsl(RAIN.sway[1])} + drop.y)) * ${glsl(RAIN.sway[0] / RAIN.flakeBox[0])}, 0.0, 0.0) : uFallen);
  vec3 low = uMiddle - 0.5 * box;
  vec3 at = low + box * fract(start - low / box);
  ivec2 cell = clamp(ivec2(floor((at.xz - uCoverRect.xy) * uCoverRect.z)), ivec2(0), textureSize(uCover, 0) - 1);
  vec2 cover = texelFetch(uCover, cell, 0).xy;
  float roof = cover.x * uCoverRect.w;
  if (splash) at.y = roof + ${glsl(RAIN.lift)};
  vec3 off = at - uEye;
  float far = length(off);
  float wide = splash ? ${glsl(RAIN.splash[0])} + ${glsl(RAIN.splash[1])} * age : max(flake ? ${glsl(RAIN.flake)} : ${glsl(RAIN.halfWidth)}, far * uView.z);
  vec3 along = splash ? vec3(0.0, wide, 0.0) : flake ? -uTrail : -uStreak * drop.w;
  vec3 side = normalize(cross(along, off) + vec3(1e-6, 0.0, 0.0));
  bool gone = at.y < roof || far < uView.y;
  gl_Position = gone ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(at + side * (position.x * wide) + along * position.y, 1.0);
  vec3 beam = at - uBeamAt.xyz;
  float reach = dot(beam, beam) + 0.01;
  float lit = uBeamAt.w * smoothstep(${glsl(RAIN.beam[0])}, ${glsl(RAIN.beam[1])}, dot(beam, uBeamAlong) / sqrt(reach)) / (1.0 + reach * ${glsl(RAIN.beam[2])});
  float lamp = cover.y * (1.0 - smoothstep(${glsl(RAIN.lampTop[0])}, ${glsl(RAIN.lampTop[0] + RAIN.lampTop[1])}, at.y - roof));
  float share = splash ? ${glsl(RAIN.shine[1])} * (1.0 - age) : (flake ? uFlakes.y : ${glsl(RAIN.shine[0] * RAIN.halfWidth)}) / wide;
  share *= 1.0 - smoothstep(${glsl(RAIN.fade[0])}, ${glsl(RAIN.fade[1])}, length(at.xz - uMiddle.xz) / box.x);
  vLight = (uSky + uLamp * lamp + vec3(lit)) * share;
  vShape = vec3(position.xy, splash ? age : -1.0);
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vShape;
varying vec3 vLight;
void main() {
  // A streak is brightest along its middle; a splash is half a ring thrown up from where the drop landed.
  float ink = vShape.z < 0.0 ? (1.0 - vShape.x * vShape.x) * 4.0 * vShape.y * (1.0 - vShape.y) : 1.0 - smoothstep(0.0, ${glsl(RAIN.ring[1])}, abs(length(vShape.xy) - ${glsl(RAIN.ring[0])}));
  gl_FragColor = vec4(vLight, ink);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** What lights the rain this frame: the haze round it and the lamps, linear. `beam`: the watched car's headlamps, where they are and where they point; null: off. */
export type RainLight = { readonly sky: THREE.Color; readonly lamps: number; readonly beam: { readonly at: THREE.Vector3; readonly along: THREE.Vector3 } | null };

const LAMP_COLOUR = new THREE.Color(0xffd9a0);
const LAMP_SHINE = 1.2;
const BEAM_SHINE = 1.6;
const _ahead = new THREE.Vector3();
const _run = new THREE.Vector3();

/** `offset`, a share of the block `box`, moved on by `dt` seconds at `velocity`. */
function carry(offset: THREE.Vector3, velocity: THREE.Vector3, box: readonly [number, number, number], dt: number): void {
  offset.set((offset.x + (velocity.x * dt) / box[0]) % 1, (offset.y + (velocity.y * dt) / box[1]) % 1, (offset.z + (velocity.z * dt) / box[2]) % 1);
}

/** The falling rain, sleet or snow: streaks and the splashes they make, and flakes, round the eye, one draw; hidden, and nothing of it worked out, while none falls. */
export class Rain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly uniforms;
  private readonly eyeWas = new THREE.Vector3();
  private readonly fall = new THREE.Vector3();
  private readonly drift = new THREE.Vector3();
  private amount = 0;

  constructor(cover: RainCover) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const drops = new Float32Array(4 * DROPS.ultra);
    const random = mulberry32(1);
    for (let at = 0; at < drops.length; at += 4) {
      for (let axis = 0; axis < 3; axis++) drops[at + axis] = random();
      drops[at + 3] = (at / 4) % SPLASH_EACH === 0 ? -1 : 0.6 + 0.4 * random();
    }
    geometry.setAttribute(DROP_ATTRIBUTE, new THREE.InstancedBufferAttribute(drops, 4));
    geometry.instanceCount = 0;
    this.uniforms = {
      uEye: { value: new THREE.Vector3() },
      uMiddle: { value: new THREE.Vector3() },
      uFallen: { value: new THREE.Vector3() },
      uStreak: { value: new THREE.Vector3(0, -1, 0) },
      uDrifted: { value: new THREE.Vector3() },
      uTrail: { value: new THREE.Vector3(0, -2 * RAIN.flake, 0) },
      uFlakes: { value: new THREE.Vector2() },
      uView: { value: new THREE.Vector4() },
      uSky: { value: new THREE.Color() },
      uLamp: { value: new THREE.Color() },
      uBeamAt: { value: new THREE.Vector4() },
      uBeamAlong: { value: new THREE.Vector3(0, 0, 1) },
      uCoverRect: { value: cover.rect },
      uCover: { value: cover.texture },
    };
    const material = new THREE.ShaderMaterial({
      name: RAIN_PORT.name,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      // A streak's winding turns with the way it runs; added light needs no order, so three's back-then-front draw is one draw too many.
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.mesh = new THREE.Mesh(geometry, portShader(material, RAIN_PORT));
    this.mesh.name = RAIN_PORT.name;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** How hard it rains and blows, and how much of it is snow (0 to 1). */
  set(rain: number, wind: number, flakes: number): void {
    this.amount = rain;
    this.fall.set(wind * WIND_SPEED * WIND_ALONG[0], -FALL_SPEED, wind * WIND_SPEED * WIND_ALONG[1]);
    this.drift.copy(this.fall).multiplyScalar(FLAKE_WIND).setY(-FLAKE_FALL);
    this.uniforms.uFlakes.value.x = flakes;
    this.mesh.visible = rain > 0;
  }

  /**
   * Once a frame while it rains: `dt` seconds of the world's own time pass (none while it stands still) in `wallDt` of the page's, which the eye moves by: over the
   * world's, slow motion made a creeping camera's every step a streak across the view. `pixel`: a pixel's width (m) a metre off; `inCabin`: the eye is in a car.
   */
  frame(camera: THREE.Camera, dt: number, wallDt: number, tier: FxTier, phone: boolean, pixel: number, inCabin: boolean, light: RainLight): void {
    const { uEye, uMiddle, uFallen, uStreak, uDrifted, uTrail, uFlakes, uView, uSky, uLamp, uBeamAt, uBeamAlong } = this.uniforms;
    this.mesh.geometry.instanceCount = Math.round(DROPS[tier] * (phone ? PHONE_SHARE : 1) * this.amount);
    const eye = uEye.value.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(_ahead).setY(0).normalize();
    uMiddle.value.copy(eye).addScaledVector(_ahead, AHEAD);
    carry(uFallen.value, this.fall, RAIN.box, dt);
    carry(uDrifted.value, this.drift, RAIN.flakeBox, dt);
    if (dt > 0) {
      _run.copy(eye).sub(this.eyeWas).divideScalar(wallDt);
      if (_run.length() > CUT_SPEED) _run.set(0, 0, 0);
      uStreak.value.copy(this.fall).sub(_run).multiplyScalar(EXPOSURE_S).clampLength(0, STREAK_MAX);
      const flake = 2 * RAIN.flake;
      const trail = uTrail.value.copy(this.drift).sub(_run).multiplyScalar(EXPOSURE_S).clampLength(flake, STREAK_MAX).length();
      // The light of a flake is spread along its trail, though not all of what physics would take.
      uFlakes.value.y = RAIN.flakeShine * RAIN.flake * Math.sqrt(flake / Math.max(trail, flake));
    }
    this.eyeWas.copy(eye);
    uView.value.set((uView.value.x + dt) % CLOCK_WRAP_S, inCabin ? NEAR.cabin : uFlakes.value.x > 0 ? NEAR.flakes : NEAR.open, pixel, 0);
    uSky.value.copy(light.sky);
    uLamp.value.copy(LAMP_COLOUR).multiplyScalar(LAMP_SHINE * light.lamps);
    if (light.beam === null) uBeamAt.value.w = 0;
    else {
      const { at, along } = light.beam;
      uBeamAt.value.set(at.x, at.y, at.z, BEAM_SHINE);
      uBeamAlong.value.copy(along);
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
