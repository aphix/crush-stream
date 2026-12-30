import { describe, expect, it } from "vitest";
import { skinKernel } from "../deform/skin-kernel.ts";
import { loadSkinKernelForTest } from "../deform/skin-kernel.test-util.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { CageRig } from "../vehicle/car-cage-rig.ts";
import { glassCorners } from "../vehicle/car-glass.ts";
import { CAR_STYLE_IDS, CAR_STYLES } from "../vehicle/car-variants.ts";
import { carInState, STATES } from "../vehicle/drawn-body.test-util.ts";
import { STYLE_CLASS } from "../vehicle/vehicle-classes.ts";
import { LEAF_FLOATS, leavesInKernel } from "./proxy-kernel.ts";
import { BELT_Y, BOX_FLOATS, PANE_GONE, PANES, PROXY_BOXES, ProxyFitter, type CageFields, type CageStyle } from "./ragdoll-proxy.ts";

/**
 * A car's proxy leaves cut in the WASM kernel against the JS (`ProxyFitter`), to the bit: every car style at rest and in each crush state, its panes standing, all
 * gone and every other one gone, and seeded fields no car has (steps, posts and holes up to the lattice's border), first with no kernel loaded, then with it.
 */
type Input = { label: string; f: CageFields; style: CageStyle; plan: Float32Array; glass: Float32Array; bits: number; belt: number };

/** `glassBits` with the panes whose turn `every` it is gone. */
const panesGone = (every: number): number => Array.from({ length: PANES }, (_, p) => (p % every === 0 ? PANE_GONE << (2 * p) : 0)).reduce((bits, pane) => bits | pane, 0);

function carInputs(): Input[] {
  const inputs: Input[] = [];
  for (const id of CAR_STYLE_IDS) {
    for (const state of STATES) {
      const { cage } = new CageRig(carInState(state.id, id, STYLE_CLASS[id]));
      const { top, covered, planBox, heightMax } = cage.fields;
      const base = { f: { top: top.slice(), covered: covered.slice(), planBox: planBox.slice(), heightMax }, style: cage.style, plan: cage.planField().slice(), glass: glassCorners(CAR_STYLES[id]), belt: CAR_STYLES[id].proxyBelt ?? BELT_Y };
      for (const [panes, bits] of [["standing", 0], ["gone", panesGone(1)], ["half gone", panesGone(2)]] as const) inputs.push({ ...base, bits, label: `${id} ${state.id}, panes ${panes}` });
    }
  }
  return inputs;
}

/** Plateaus of seeded heights with lone posts, holes and tilted patches, over the whole lattice: nodes on its border, cliffs, and leaves with no node inside the rim. */
function seededInput(seed: number, like: Input): Input {
  let r = seed;
  const draw = (): number => (r = (r * 1103515245 + 12345) >>> 0) / 4294967296;
  const { nu, nv, step, u0, v0 } = like.style;
  const top = new Float32Array(nu * nv).fill(NaN);
  const covered = new Uint8Array(nu * nv);
  const plan = new Float32Array(nu * nv);
  for (let patch = 0; patch < 40; patch++) {
    const [i, j, wide, long, y, slope] = [Math.floor(draw() * nu), Math.floor(draw() * nv), 1 + Math.floor(draw() ** 2 * nu), 1 + Math.floor(draw() ** 2 * nv), 0.3 + 1.2 * draw(), draw() < 0.3 ? 0.02 * draw() : 0];
    const hole = draw() < 0.2;
    for (let b = j; b < Math.min(nv, j + long); b++) {
      for (let a = i; a < Math.min(nu, i + wide); a++) {
        top[b * nu + a] = hole ? NaN : y + slope * (a - i);
        covered[b * nu + a] = hole ? 0 : 1;
      }
    }
  }
  for (let n = 0; n < plan.length; n++) plan[n] = covered[n] === 1 ? -0.3 * draw() ** 2 : 0.1;
  return { ...like, label: `seeded field ${seed}`, f: { top, covered, planBox: Float64Array.of(u0, u0 + (nu - 1) * step, v0, v0 + (nv - 1) * step), heightMax: 2 }, plan };
}

function boxesOf(fitter: ProxyFitter, input: Input): Float64Array {
  fitter.fit(input.f, input.style, input.plan, input.glass, input.bits, input.belt);
  return fitter.boxes.slice(0, fitter.count * BOX_FLOATS);
}

describe("given every car style's cage at rest and after crushes, and fields no car has", () => {
  // mutation: sed -i 's/this.lo\[k\] = found\[o + LEAF.lo\]!;/this.lo[k] = found[o + LEAF.hi]!;/' src/game/present/ragdoll-proxy.ts
  it("when the boxes the dummies meet are cut in the kernel, then every number of every box is the JS's to the bit", async () => {
    expect(skinKernel(), "the JS leg runs with no kernel").toBeNull();
    const cars = carInputs();
    const inputs = [...cars, ...Array.from({ length: 60 }, (_, seed) => seededInput(7919 * (seed + 1), cars[seed % cars.length]!))];
    const fitter = new ProxyFitter();
    const js = inputs.map((input) => boxesOf(fitter, input));
    expect(js.filter((boxes) => boxes.length >= (PROXY_BOXES - 1) * BOX_FLOATS).length, "control: cars that use every box").toBeGreaterThan(0);
    await loadSkinKernelForTest();
    for (const [k, input] of inputs.entries()) {
      expect(leavesInKernel(input.f, input.style, input.plan, new Uint8Array(0), input.belt, new Int32Array(4), new Float64Array(PROXY_BOXES * LEAF_FLOATS)), `${input.label}: the kernel takes its lattice`).toBeGreaterThanOrEqual(0);
      expect(firstMismatch(boxesOf(fitter, input), js[k]!), input.label).toBeUndefined();
    }
  });
});
