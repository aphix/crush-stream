import { afterEach, describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { GQ, G } from "./ground-clock.ts";
import { Ground, setGround } from "./ground.ts";
import { mulberry32 } from "./placements.ts";
import { armSolids, armTops, BAKE, C_ARG, C_H, C_OWNER, C_TOUCH, HIT_SIZE, Surface, wheelContact } from "./surfaces.ts";

/**
 * A wheel's footprint (`wheelContact`) leaves a point unasked when the highest the static ground stands over the whole footprint puts it
 * under the best rise so far, less the arcs' margin; the arcs' pass asks it only when it neighbours a ring's highest point. Every answer
 * must be the one the all-points reading gives (`BAKE.on` false, as `--verify`'s live reference), bit for bit.
 */
const PLANES = 40;
const HUBS = 1000;
const SPAN = 6;
const PROPS = 30;
/** The square the props stand in and the wheels are read over (half side, m): several index cells, some of them empty. */
const YARD = 20;

/** Rectangles of random height (0 to 0.5 m) over a floor, so edges and steps lie all over the square. */
function patchwork(random: () => number): Ground {
  const g = new Ground();
  g.addPlane(0, -50, 50, -50, 50, Infinity);
  for (let k = 0; k < PLANES; k++) {
    const x0 = (random() * 2 - 1) * SPAN;
    const z0 = (random() * 2 - 1) * SPAN;
    g.addPlane(random() * 0.5, x0, x0 + 0.3 + random() * 3, z0, z0 + 0.3 + random() * 3, Infinity);
  }
  return g;
}

/** One floor, so the only ground query that lists its candidates (`findAll`) is the solids'. */
function flat(): Ground {
  const g = new Ground();
  g.addPlane(0, -50, 50, -50, 50, Infinity);
  return g;
}

/** Boxes 0.4 to 1 m on a side and up to 0.5 m high scattered over the square, as solid props are: more than the index takes whole, so it lists them by cell. */
function props(random: () => number): Surface {
  const solids = new Surface();
  for (let k = 0; k < PROPS; k++) solids.addPrism({ x: (random() * 2 - 1) * YARD, z: (random() * 2 - 1) * YARD, yaw: random() * 6.28, hx: 0.2 + random() * 0.3, hz: 0.2 + random() * 0.3, base: 0, top: 0.1 + random() * 0.4, id: k, moves: false });
  return solids;
}

/** Half the side (m) of the roof over the wheels, and its height (m): over every hub's reach. */
const ROOF_HALF = 2 * SPAN;
const ROOF_Y = 1.6;

/** Another car's roof over the whole square, higher than any hub: its box is within every tyre's reach and it answers none. */
function roof(): Surface {
  const tops = new Surface();
  tops.addGrid({ nu: 2, nv: 2, step: 2 * ROOF_HALF, stepV: 2 * ROOF_HALF, u0: -ROOF_HALF, v0: -ROOF_HALF, heights: new Float32Array(4).fill(ROOF_Y), ox: 0, oy: 0, oz: 0, reach: 0.25 });
  tops.own(0, 0);
  // Unsealed, a surface lists no patch: no tyre would find a roof beside it.
  tops.seal();
  return tops;
}

/** Nodes a side of the roof with wells, 0.1 m apart about its middle, and the plan radius (m) past which it has none. */
const DECK_NODES = 81;
const DECK_REACH = 3.8;

/** Another car's roof 1.2 m high with a well 0.4 m high, two nodes wide, every metre each way, turned and tilted over the middle of the square. `sure`: marked a disc, which no scan of its nodes rules out for a tyre. */
function wellRoof(sure: boolean): Surface {
  const tops = new Surface();
  const half = (DECK_NODES - 1) / 20;
  const heights = Float32Array.from({ length: DECK_NODES * DECK_NODES }, (_, k) => {
    const [i, j] = [k % DECK_NODES, Math.floor(k / DECK_NODES)];
    if (Math.hypot(i / 10 - half, j / 10 - half) > DECK_REACH) return NaN;
    return i % 10 < 2 && j % 10 < 2 ? 0.4 : 1.2;
  });
  const axes = new Float64Array(9);
  axesOf(0.7, 0.04, -0.05, axes);
  tops.addGrid({ nu: DECK_NODES, nv: DECK_NODES, step: 0.1, stepV: 0.1, u0: -half, v0: -half, heights, hmax: 1.2, ox: 0, oy: 0, oz: 0, axes, reach: 0.25, radius: sure ? 1000 : undefined });
  tops.own(0, 0);
  tops.seal();
  return tops;
}

/** The body's rotation (world x, y, z axes) turned `yaw` about up, then pitched `pitch` about its own x and rolled `roll` about its own z. */
function axesOf(yaw: number, pitch: number, roll: number, out: Float64Array): void {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // x axis, y axis, z axis of R = Ry · Rx · Rz.
  out.set([cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr, -cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr, sy * cp, -sp, cy * cp]);
}

function readAll(seed: number, bake: boolean, solids = false, ground: Ground | null = null): { rows: number[][]; seeks: number; solidFinds: number } {
  const random = mulberry32(seed);
  setGround(ground ?? (solids ? flat() : patchwork(random)));
  if (solids) armSolids(props(random));
  const span = solids ? YARD : SPAN;
  const hub = new Float64Array(3);
  const axes = new Float64Array(9);
  const out = new Float64Array(HIT_SIZE);
  const rows: number[][] = [];
  BAKE.on = bake;
  GQ.on = true;
  GQ.calls[G.seek] = 0;
  GQ.calls[G.findAll] = 0;
  try {
    for (let k = 0; k < HUBS; k++) {
      hub.set([(random() * 2 - 1) * span, 0.3 + random() * 0.5, (random() * 2 - 1) * span]);
      axesOf(random() * 6.28, (random() - 0.5) * 0.4, (random() - 0.5) * 0.4, axes);
      wheelContact(hub, axes, 0.8 + random() * 0.6, 0.9 + random() * 0.3, -1, out);
      rows.push(Array.from(out.subarray(0, C_TOUCH + 1)));
    }
  } finally {
    BAKE.on = true;
    GQ.on = false;
  }
  return { rows, seeks: GQ.calls[G.seek]!, solidFinds: GQ.calls[G.findAll]! };
}

/** Nodes a side of the grids below, 1 m apart about the middle. */
const NODES = 40;

/** Ground folded like a fan across z: every metre its slope turns from `slope` to -`slope` (m/m) or back. */
function fan(slope: number): Ground {
  const g = new Ground();
  const heights = Float32Array.from({ length: NODES * NODES }, (_, k) => slope * (Math.floor(k / NODES) % 2));
  g.addGrid({ nu: NODES, nv: NODES, step: 1, stepV: 1, u0: 0, v0: 0, heights, ox: -NODES / 2, oy: 0, oz: -NODES / 2, reach: Infinity, unbounded: true });
  return g;
}

/** How high (m) the terrain stands over the road at the seam below. */
const SEAM = 0.01;

/** A level road on its crease up to z = 0, level terrain `SEAM` over it past there. */
function seam(): Ground {
  const g = new Ground();
  const lat = Float32Array.from({ length: NODES * NODES }, (_, k) => (Math.floor(k / NODES) <= NODES / 2 ? 0 : NaN));
  const level = new Float32Array(NODES * NODES);
  g.addGrid({ nu: NODES, nv: NODES, step: 1, stepV: 1, u0: 0, v0: 0, heights: level.slice().fill(SEAM), crease: [level, lat, level], ox: -NODES / 2, oy: 0, oz: -NODES / 2, reach: Infinity, unbounded: true });
  return g;
}

/** Half the width (m) of the road below: its edges lie inside a cell, where the lateral is clamped. */
const ROAD_HALF = 4.5;

/** A road along z on its crease at every node: the lateral runs on past both edges, and its bank (the drop) changes with every node row, so it is gentle at its middle and waves at its edges. */
function road(): Ground {
  const random = mulberry32(9);
  const g = new Ground();
  const rows = Array.from({ length: NODES }, () => [0.02 * random(), 0.1 + 0.15 * random()] as const);
  const of = (read: (i: number, j: number) => number): Float32Array => Float32Array.from({ length: NODES * NODES }, (_, k) => read(k % NODES, Math.floor(k / NODES)));
  const centre = of((_, j) => rows[j]![0]);
  const lat = of((i) => (i - NODES / 2) / ROAD_HALF);
  const drop = of((_, j) => rows[j]![1]);
  g.addGrid({ nu: NODES, nv: NODES, step: 1, stepV: 1, u0: 0, v0: 0, heights: centre, crease: [centre, lat, drop], ox: -NODES / 2, oy: 0, oz: -NODES / 2, reach: Infinity, unbounded: true });
  return g;
}

/** The contact of a wheel at (0.3, 0.45, `z`) on `axes`, with the footprint's skips (`bake`) or with every point asked; `scale` and `across` its size (`wheelContact`). */
function contactAt(z: number, axes: Float64Array, bake: boolean, scale = 1, across = 1): number[] {
  const out = new Float64Array(HIT_SIZE);
  BAKE.on = bake;
  try {
    wheelContact(Float64Array.of(0.3, 0.45, z), axes, scale, across, -1, out);
  } finally {
    BAKE.on = true;
  }
  return Array.from(out.subarray(0, C_TOUCH + 1));
}

/** The footprint's first points are its five rings' bottoms (`C_ARG` under this). */
const RING_BOTTOMS = 5;

describe("given wheels under another car's roof, too high for any to touch, over one grid of ground", () => {
  afterEach(() => {
    armTops(null);
    setGround(null);
  });

  it("when the ground's slope turns by 0 to 0.07 m/m each metre, then every contact entry is the same bit for bit as with every point asked", () => {
    armTops(roof());
    for (const slope of [0, 0.01, 0.02, 0.03, 0.035]) {
      const skipped = readAll(1, true, false, fan(slope));
      const asked = readAll(1, false, false, fan(slope));
      for (let k = 0; k < HUBS; k++) expect(firstMismatch(skipped.rows[k], asked.rows[k]), `slope ${slope} wheel ${k}`).toBeUndefined();
    }
  });

  it("when the slope turns by 0.04 m/m or less, then only a wheel's five ring bottoms and its hub ask the ground", () => {
    armTops(roof());
    for (const slope of [0, 0.02]) expect(readAll(1, true, false, fan(slope)).seeks / HUBS, `slope ${slope}: seeks a wheel`).toBeLessThanOrEqual(6);
  });

  it("when a small wide wheel, turned and leaning, rolls over a fold of 0.086 m/m, where an arc reads higher than its ring's bottom, then it is read as with every point asked", () => {
    armTops(roof());
    setGround(fan(0.043));
    const axes = new Float64Array(9);
    let arcs = 0;
    for (const yaw of [-0.4, 0.4]) {
      for (const roll of [-0.12, 0.12]) {
        axesOf(yaw, 0, roll, axes);
        for (let mm = -60; mm <= 60; mm++) {
          const asked = contactAt(mm / 1000, axes, false, 0.8, 1.3);
          if (asked[C_ARG]! >= RING_BOTTOMS) arcs++;
          expect(firstMismatch(contactAt(mm / 1000, axes, true, 0.8, 1.3), asked), `yaw ${yaw} roll ${roll} hub at z ${mm} mm`).toBeUndefined();
        }
      }
    }
    expect(arcs, "control: wheels an arc of theirs sets the contact of").toBeGreaterThan(0);
  });

  it("when a wheel leaning 60 degrees rolls over a fold of 0.05 m/m, where an arc reads higher than its ring's bottom though no upright wheel's would, then it is read as with every point asked", () => {
    armTops(roof());
    setGround(fan(0.025));
    const axes = new Float64Array(9);
    let arcs = 0;
    for (const yaw of [-0.4, 0, 0.4]) {
      axesOf(yaw, 0, 1.05, axes);
      for (let mm = -60; mm <= 60; mm++) {
        const asked = contactAt(mm / 1000, axes, false);
        if (asked[C_ARG]! >= RING_BOTTOMS) arcs++;
        expect(firstMismatch(contactAt(mm / 1000, axes, true), asked), `yaw ${yaw} hub at z ${mm} mm`).toBeUndefined();
      }
    }
    expect(arcs, "control: wheels an arc of theirs sets the contact of").toBeGreaterThan(0);
  });

  it("when the ground is a banked, waving road on its crease at every node, then every contact entry is the same bit for bit as with every point asked, and arcs set some of them", () => {
    armTops(roof());
    let arcs = 0;
    for (const seed of [1, 2, 3, 4]) {
      const skipped = readAll(seed, true, false, road());
      const asked = readAll(seed, false, false, road());
      for (let k = 0; k < HUBS; k++) {
        if (asked.rows[k]![C_ARG]! >= RING_BOTTOMS) arcs++;
        expect(firstMismatch(skipped.rows[k], asked.rows[k]), `seed ${seed} wheel ${k}`).toBeUndefined();
      }
    }
    expect(arcs, "control: wheels an arc of theirs sets the contact of").toBeGreaterThan(0);
  });

  it("when level terrain stands a centimetre over the level road at its seam, then a wheel rolling over the seam reads it as with every point asked, on the terrain before its hub is", () => {
    armTops(roof());
    setGround(seam());
    const axes = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);
    expect(contactAt(-0.02, axes, false)[C_H]! - contactAt(-0.5, axes, false)[C_H]!, "control: 2 cm short of the seam the tread stands on the terrain").toBeGreaterThan(SEAM / 2);
    for (let mm = -500; mm <= 500; mm += 10) expect(firstMismatch(contactAt(mm / 1000, axes, true), contactAt(mm / 1000, axes, false)), `hub at z ${mm} mm`).toBeUndefined();
  });
});

describe("given wheels over a patchwork of steps and edges", () => {
  afterEach(() => {
    armSolids(null);
    armTops(null);
    setGround(null);
  });

  it("when a car's tilted roof with wells in it stands over them, then every contact entry is the same bit for bit as with that roof asked by every tyre near it, and fewer than half as many points ask it", () => {
    let answered = 0;
    let points = 0;
    let all = 0;
    for (const seed of [1, 2, 3, 4]) {
      const [scanned, sure] = [false, true].map((asked) => {
        armTops(wellRoof(asked));
        GQ.calls[G.seekTops] = 0;
        const { rows } = readAll(seed, true, false, flat());
        return { rows, asked: GQ.calls[G.seekTops]! };
      });
      for (let k = 0; k < HUBS; k++) {
        if (sure!.rows[k]![C_OWNER] === 0) answered++;
        expect(firstMismatch(scanned!.rows[k], sure!.rows[k]), `seed ${seed} wheel ${k}`).toBeUndefined();
      }
      points += scanned!.asked;
      all += sure!.asked;
    }
    expect(answered, "control: wheels the roof holds").toBeGreaterThan(0);
    expect(points, `points that asked the roof, against ${all}`).toBeLessThan(0.5 * all);
  });

  it("when another car's roof stands over the same wheels, too high for any to touch, then every contact entry is the same bit for bit as with every point asked, and the ground is asked at least a fifth fewer times", () => {
    const tops = roof();
    armTops(tops);
    expect(tops.nAlways, "control: the roofs a tyre finds beside it").toBe(1);
    for (const seed of [1, 2, 3]) {
      const skipped = readAll(seed, true);
      const asked = readAll(seed, false);
      for (let k = 0; k < HUBS; k++) expect(firstMismatch(skipped.rows[k], asked.rows[k]), `seed ${seed} wheel ${k}`).toBeUndefined();
      expect(skipped.seeks, `seed ${seed}: seeks ${skipped.seeks} against ${asked.seeks}`).toBeLessThan(0.8 * asked.seeks);
    }
  });

  it("when 1000 wheels are read with the footprint's skip and with every point asked, then every contact entry is the same bit for bit", () => {
    for (const seed of [1, 2, 3]) {
      const skipped = readAll(seed, true);
      const asked = readAll(seed, false);
      for (let k = 0; k < HUBS; k++) expect(firstMismatch(skipped.rows[k], asked.rows[k]), `seed ${seed} wheel ${k}`).toBeUndefined();
    }
  });

  it("when the same wheels are read, then the skip asks the ground at least a fifth fewer times than asking every point", () => {
    const skipped = readAll(1, true);
    const asked = readAll(1, false);
    expect(skipped.seeks, `seeks ${skipped.seeks} against ${asked.seeks}`).toBeLessThan(0.8 * asked.seeks);
  });

  it("when the same wheels are read among 30 solid props, then every contact entry is the same bit for bit with the solids left unasked where they list nothing", () => {
    for (const seed of [1, 2, 3]) {
      const skipped = readAll(seed, true, true);
      const asked = readAll(seed, false, true);
      for (let k = 0; k < HUBS; k++) expect(firstMismatch(skipped.rows[k], asked.rows[k]), `seed ${seed} wheel ${k}`).toBeUndefined();
    }
  });

  it("when wheels are read among 30 solid props, then the solids are asked of at least a fifth fewer points than asking every point", () => {
    const skipped = readAll(1, true, true);
    const asked = readAll(1, false, true);
    expect(skipped.solidFinds, `solid finds ${skipped.solidFinds} against ${asked.solidFinds}`).toBeLessThan(0.8 * asked.solidFinds);
  });

  it("when a hub stands in an empty index cell with a prop in the next cell 0.3 m from its hub along its roll, then the solids are asked and the prop is read as the all-points reading reads it", () => {
    const solids = new Surface();
    solids.addPrism({ x: 0, z: 8.6, yaw: 0, hx: 1, hz: 0.3, base: 0, top: 0.4, id: 0, moves: false });
    // Nine more, far off, so the index lists by cell (`INDEX_FROM`).
    for (let k = 1; k <= 9; k++) solids.addPrism({ x: -40 - 4 * k, z: 30, yaw: 0, hx: 0.3, hz: 0.3, base: 0, top: 0.4, id: k, moves: false });
    setGround(flat());
    armSolids(solids);
    const hub = Float64Array.of(0, 0.45, 7.99);
    const axes = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1);
    const [asked, skipped] = [false, true].map((bake) => {
      const out = new Float64Array(HIT_SIZE);
      BAKE.on = bake;
      try {
        wheelContact(hub, axes, 1, 1, -1, out);
      } finally {
        BAKE.on = true;
      }
      return Array.from(out.subarray(0, C_TOUCH + 1));
    });
    expect(asked[0]!, "control: the prop's top is under the tread").toBeGreaterThan(-0.1);
    expect(firstMismatch(skipped, asked)).toBeUndefined();
  });

  it("when a wheel stands on ground whose slope turns by 0.04 m/m along each axis (a tread's tenth to a millimetre of arc over its ring bottom), then only its five ring bottoms and its hub ask the ground", () => {
    const g = new Ground();
    const N = 40;
    // A checkerboard of 0.02 m over 1 m nodes: slopes of +-0.02 side by side, a spread of 0.04 either way.
    const heights = Float32Array.from({ length: N * N }, (_, k) => 0.02 * ((Math.floor(k / N) + (k % N)) % 2));
    g.addGrid({ nu: N, nv: N, step: 1, stepV: 1, u0: 0, v0: 0, heights, ox: -N / 2, oy: 0, oz: -N / 2, reach: Infinity, unbounded: true });
    setGround(g);
    GQ.on = true;
    GQ.calls[G.seek] = 0;
    try {
      wheelContact(Float64Array.of(0.3, 0.45, 0.3), Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1), 1, 1, -1, new Float64Array(HIT_SIZE));
    } finally {
      GQ.on = false;
    }
    expect(GQ.calls[G.seek], "seeks of one wheel").toBeLessThanOrEqual(6);
  });
});
