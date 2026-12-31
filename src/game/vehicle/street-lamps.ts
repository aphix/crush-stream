import * as THREE from "three";
import { glslFloat } from "./car-finish.ts";

/**
 * The street lamps' light on whatever stands or lies near one. Hundreds of lamps are far too many for lights of the scene's own: a grid of the course holds the globes of the two nearest for
 * every square, so each lit fragment reads one texel and takes one light, that of the two which lights it more, on every material that calls `lightByStreetLamps` (WebGPU: `StreetLampLight`).
 * By the square alone the light would change from one lamp to the next along its straight edge, up to a metre from where the two are equal.
 */

/** Where a lamp's globe hangs (m), and how many times the size of a common lamp it is: it lights that much farther, as brightly. */
export type LampHead = Readonly<{ x: number; y: number; z: number; size: number }>;
/** Whether there is no power at (x, z). */
export type DarkAt = (x: number, z: number) => boolean;

/** A lamp's light: warm (linear), its strength (cd), the globe's size as it softens the light close by (m²), how far it reaches (m) and the share of it the street throws back on what faces away. */
export const STREET_LAMP = { colour: [1, 0.72, 0.4], candela: 75, soft: 20, reach: 12, bounce: 0.12 } as const;

/** Side (m) of a grid square, and the most squares along a side: a wider course has wider ones. */
const SQUARE = 2;
const MOST_SQUARES = 256;
/** Lamps a square holds, the nearest first, and the numbers of each: how far its globe is from the square's middle along x and z, and its height and size, both 0 where there is none. */
const LAMPS = 2;
const NUMBERS = 4;
/** Two whole numbers go in one float, which holds 24 bits: offsets of 12 each, in lamps' sizes; heights of 15, in 1/32 m from 512 m under the ground up, and sizes of 9, in 1/64. */
export const LAMP_CODE = { offsets: 4096, noOffset: 2048, heights: 32, lowest: 512, sizes: 512, size: 64 } as const;
/** The step of an offset for squares `square` m wide: the furthest a lamp half as large as a common one can light a square from is 2047 of them. */
const offsetStep = (square: number): number => (STREET_LAMP.reach + 2 * square) / (LAMP_CODE.noOffset - 1);

/** The one empty grid, for wherever no lamp stands. */
const NO_LAMPS = gridTexture(new Float32Array(NUMBERS), 1, 1);
/** What every shader reads: the grid (an empty square until a course has lamps), and its low corner (x, z), its squares a metre and how strongly the lamps shine (0 by day and on a phone, whose lamps keep their painted pools). */
export const STREET_LAMP_GRID = { value: NO_LAMPS };
export const STREET_LAMP_GROUND = { value: new THREE.Vector4(0, 0, 1, 0) };

function gridTexture(data: Float32Array<ArrayBuffer>, width: number, height: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/** The lamps of the course that stands, by their numbers among its props. */
export class StreetLamps {
  private readonly heads: ReadonlyMap<number, LampHead>;
  private readonly broken = new Set<number>();
  private isDark: DarkAt | null = null;
  private readonly texture: THREE.DataTexture;
  private readonly data: Float32Array<ArrayBuffer>;
  private readonly square: number;
  private readonly lowX: number;
  private readonly lowZ: number;
  private readonly columns: number;
  private readonly rows: number;

  constructor(heads: ReadonlyMap<number, LampHead>) {
    this.heads = heads;
    let [lowX, highX, lowZ, highZ] = [Infinity, -Infinity, Infinity, -Infinity];
    let largest = 0;
    for (const { x, z, size } of heads.values()) {
      largest = Math.max(largest, size);
      lowX = Math.min(lowX, x);
      highX = Math.max(highX, x);
      lowZ = Math.min(lowZ, z);
      highZ = Math.max(highZ, z);
    }
    const reach = largest * STREET_LAMP.reach;
    // A square of dark on either side, and two that rounding up may add.
    this.square = Math.max(SQUARE, (Math.max(highX - lowX, highZ - lowZ) + 2 * reach) / (MOST_SQUARES - 4));
    // A square of night all round: a fragment off the grid reads its edge.
    const margin = reach + this.square;
    this.lowX = Math.fround(lowX - margin);
    this.lowZ = Math.fround(lowZ - margin);
    this.columns = Math.ceil((highX + margin - this.lowX) / this.square) + 1;
    this.rows = Math.ceil((highZ + margin - this.lowZ) / this.square) + 1;
    this.data = new Float32Array(NUMBERS * this.columns * this.rows);
    this.texture = gridTexture(this.data, this.columns, this.rows);
    this.relight();
    STREET_LAMP_GRID.value = this.texture;
    STREET_LAMP_GROUND.value.set(this.lowX, this.lowZ, 1 / this.square, STREET_LAMP_GROUND.value.w);
  }

  /** Prop `index` is broken, or stands again: a lamp's light goes with it. */
  follow(index: number, broken: boolean): void {
    if (!this.heads.has(index) || this.broken.has(index) === broken) return;
    if (broken) this.broken.add(index);
    else this.broken.delete(index);
    this.relight();
  }

  /** The lamps where `isDark` says so give no light, until told again. */
  darken(isDark: DarkAt): void {
    this.isDark = isDark;
    this.relight();
  }

  /** The course is left: nothing lights the next one until it brings its own. */
  dispose(): void {
    if (STREET_LAMP_GRID.value === this.texture) STREET_LAMP_GRID.value = NO_LAMPS;
    this.texture.dispose();
  }

  private middle(low: number, square: number): number {
    return low + (square + 0.5) * this.square;
  }

  /** Every square takes the two unbroken lamps that reach any of it and are nearest, for their size. */
  private relight(): void {
    const { data, square, columns, rows } = this;
    data.fill(0);
    const nearest = new Float32Array(LAMPS * columns * rows).fill(Infinity);
    const step = offsetStep(square);
    const offsetCode = (metres: number, size: number): number => Math.round(metres / size / step) + LAMP_CODE.noOffset;
    for (const [index, { x, y, z, size }] of this.heads) {
      if (this.broken.has(index) || this.isDark?.(x, z) === true) continue;
      const lit = size * STREET_LAMP.reach + square;
      const lastRow = Math.floor((z + lit - this.lowZ) / square);
      const lastColumn = Math.floor((x + lit - this.lowX) / square);
      for (let row = Math.max(0, Math.floor((z - lit - this.lowZ) / square)); row <= Math.min(rows - 1, lastRow); row++) {
        for (let column = Math.max(0, Math.floor((x - lit - this.lowX) / square)); column <= Math.min(columns - 1, lastColumn); column++) {
          const dx = x - this.middle(this.lowX, column);
          const dz = z - this.middle(this.lowZ, row);
          const far = (dx * dx + dz * dz) / (size * size);
          const at = row * columns + column;
          if (far * size * size > lit * lit || far >= nearest[LAMPS * at + 1]!) continue;
          const isNearest = far < nearest[LAMPS * at]!;
          if (isNearest) {
            nearest[LAMPS * at + 1] = nearest[LAMPS * at]!;
            data[NUMBERS * at + 2] = data[NUMBERS * at]!;
            data[NUMBERS * at + 3] = data[NUMBERS * at + 1]!;
          }
          const place = isNearest ? 0 : 1;
          nearest[LAMPS * at + place] = far;
          data[NUMBERS * at + 2 * place] = offsetCode(dx, size) * LAMP_CODE.offsets + offsetCode(dz, size);
          data[NUMBERS * at + 2 * place + 1] = Math.round((y + LAMP_CODE.lowest) * LAMP_CODE.heights) * LAMP_CODE.sizes + Math.round(size * LAMP_CODE.size);
        }
      }
    }
    this.texture.needsUpdate = true;
  }
}

/** The street lamps as one light of a WebGPU scene: every lit material takes it, as it takes the sun, with no patch of its own. WebGL draws nothing of it. */
export class StreetLampLight extends THREE.Light {
  constructor() {
    super();
    this.matrixAutoUpdate = false;
  }
}

/** The share of a lamp's light that counts for what is turned away from it, when one of two is chosen. */
export const LAMP_TURNED = 1e-3;

const LAMP_PARS = /* glsl */ `
uniform highp sampler2D streetLampGrid;
uniform vec4 streetLampGround;
/** From \`spot\` toward the lamp of \`code\` in a square round \`middle\`, in its sizes, and how much of its strength comes that far: 0 where there is none. */
vec4 streetLampFrom(vec2 code, vec2 middle, vec3 spot) {
  if (code.y == 0.0) return vec4(0.0, 1.0, 0.0, 0.0);
  float size = mod(code.y, ${glslFloat(LAMP_CODE.sizes)}) / ${glslFloat(LAMP_CODE.size)};
  float height = floor(code.y / ${glslFloat(LAMP_CODE.sizes)}) / ${glslFloat(LAMP_CODE.heights)} - ${glslFloat(LAMP_CODE.lowest)};
  vec2 offset = (vec2(floor(code.x / ${glslFloat(LAMP_CODE.offsets)}), mod(code.x, ${glslFloat(LAMP_CODE.offsets)})) - ${glslFloat(LAMP_CODE.noOffset)}) * (${glslFloat(STREET_LAMP.reach)} + 2.0 / streetLampGround.z) / ${glslFloat(LAMP_CODE.noOffset - 1)};
  vec3 away = (vec3(middle.x, height, middle.y) - spot) / size + vec3(offset.x, 0.0, offset.y);
  float far = dot(away, away);
  float fades = max(0.0, 1.0 - far / ${glslFloat(STREET_LAMP.reach ** 2)});
  return vec4(away, fades * fades / (far + ${glslFloat(STREET_LAMP.soft)}));
}`;

/** Before `<lights_fragment_end>` of a lit material: the lamp that lights the spot more as one more light through three's own equations, so skin, paint and wet asphalt each take it as they take the sun. */
const LAMP_LIGHT = /* glsl */ `
if (streetLampGround.w > 0.0) {
  vec3 lampSpot = cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz;
  vec2 lampSquare = floor((lampSpot.xz - streetLampGround.xy) * streetLampGround.z);
  vec4 lampCodes = texelFetch(streetLampGrid, clamp(ivec2(lampSquare), ivec2(0), textureSize(streetLampGrid, 0) - 1), 0);
  if (lampCodes.y > 0.0) {
    vec2 lampMiddle = streetLampGround.xy + (lampSquare + 0.5) / streetLampGround.z;
    vec4 lampOne = streetLampFrom(lampCodes.xy, lampMiddle, lampSpot);
    vec4 lampOther = streetLampFrom(lampCodes.zw, lampMiddle, lampSpot);
    vec3 lampFacing = (vec4(geometryNormal, 0.0) * viewMatrix).xyz;
    // What faces away from both still takes the nearer one.
    vec2 lampGives = vec2(lampOne.w, lampOther.w) * (max(vec2(0.0), vec2(dot(lampFacing, normalize(lampOne.xyz)), dot(lampFacing, normalize(lampOther.xyz)))) + ${glslFloat(LAMP_TURNED)});
    vec4 lampAway = lampGives.x >= lampGives.y ? lampOne : lampOther;
    vec3 lampColour = vec3(${STREET_LAMP.colour.map(glslFloat).join(", ")}) * (${glslFloat(STREET_LAMP.candela)} * streetLampGround.w);
    IncidentLight lampLight;
    lampLight.visible = true;
    lampLight.direction = normalize((viewMatrix * vec4(lampAway.xyz, 0.0)).xyz);
    lampLight.color = lampColour * lampAway.w;
    RE_Direct(lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
    irradiance += ${glslFloat(STREET_LAMP.bounce)} * max(lampOne.w, lampOther.w) * lampColour;
  }
}`;

/** The lamps' light in a lit material's WebGL program: called from the material's own compile hook. */
export function lightByStreetLamps(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.streetLampGrid = STREET_LAMP_GRID;
  shader.uniforms.streetLampGround = STREET_LAMP_GROUND;
  shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>${LAMP_PARS}`).replace("#include <lights_fragment_end>", `${LAMP_LIGHT}\n#include <lights_fragment_end>`);
}
