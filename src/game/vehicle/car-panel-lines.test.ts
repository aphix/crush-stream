import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { hypot2 } from "../kernel/physics-core.js";
import { makeChassisGeometry } from "./car-chassis-mesh.ts";
import { makeBodyChromeStrips, makeBodyGlassTrim, makeRearSideGlass, pinchedLineZ } from "./car-glass.ts";
import { makeGreenhouseFrame } from "./car-greenhouse-mesh.ts";
import { beltY } from "./car-lines.ts";
import { bootCut, bootCutAt, glassTopY, glassX, lerp, makeTrunkGeometry, ROCKER } from "./car-mesh.ts";
import { CAR_STYLES, drawnStyle, type BodyStyle } from "./car-variants.ts";
import { panelRegions } from "./car-panels.ts";
import { archLipGeometry, loftSideX } from "./car-well-mesh.ts";

// How the car as built lines up: its window's trim, its lid's shut gap, its sail's foot, its sill and its chrome strips, undamaged.

const COUPE = CAR_STYLES.coupe;
const DRAWN = drawnStyle(COUPE);
const LID = COUPE.boot as Extract<BodyStyle["boot"], { kind: "lid" }>;
const TWO_SIDED = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const DOWN = new THREE.Vector3(0, -1, 0);

const pointOf = (geo: THREE.BufferGeometry, v: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(geo.getAttribute("position"), v);
const loftOf = (geo: THREE.BufferGeometry): { ring: number; slices: number } => geo.userData.loft as { ring: number; slices: number };
/** The right side's (+x) sail of `style`. */
const sailOf = (style: BodyStyle): THREE.BufferGeometry => makeGreenhouseFrame(style).find((g) => g.name === "rear" && g.getAttribute("position").getX(0) > 0)!;

/** The bead is 1 cm across: read from the side it shows this much of it (m), least and most, at every station of its run. */
const BEAD_SHOWS = [0.009, 0.0108] as const;
/** Sight lines across the window's line, this far apart (m), out to 2 cm either side. */
const BEAD_STEP = 0.00025;

/** The [z, y] `off` (m, + away from the glass) across the coupe's pinched window line, `u` of the way up it (0 belt, 1 top). */
function acrossWindowLine(u: number, off: number): readonly [number, number] {
  const { zRearBot, zRearTop } = COUPE.quarter;
  const pinch = COUPE.cPillar!.pinch!;
  const [low, high] = [beltY(zRearBot, DRAWN), glassTopY(zRearTop + pinch, DRAWN)];
  const at = (share: number): [number, number] => [pinchedLineZ(zRearBot, zRearTop, pinch, share), lerp(low, high, 1 - (1 - share) ** 2)];
  const [[z0, y0], [z, y], [z1, y1]] = [at(u - 0.01), at(u), at(u + 0.01)];
  const run = hypot2(z1 - z0, y1 - y0);
  return [z - ((y1 - y0) / run) * off, y + ((z1 - z0) / run) * off];
}

/** How wide (m) `trimmed`'s quarter trim shows, read straight in from the side at stations along the coupe's pinched rear edge, past `style`'s body. */
function beadWidths(style: BodyStyle, trimmed = style): { shown: number; sliver: number }[] {
  const body = new THREE.Mesh(makeChassisGeometry(style), TWO_SIDED);
  const trim = new THREE.Mesh(makeBodyGlassTrim(trimmed, true).sideFrames, TWO_SIDED);
  const ray = new THREE.Raycaster();
  return Array.from({ length: 19 }, (_, k) => {
    let shown = 0;
    let sliver = 0;
    for (let off = -0.02; off <= 0.02; off += BEAD_STEP) {
      const [z, y] = acrossWindowLine((k + 1) * 0.05, off);
      ray.set(new THREE.Vector3(3, y, z), new THREE.Vector3(-1, 0, 0));
      const first = ray.intersectObjects([body, trim], false)[0];
      if (first?.object === trim) shown += BEAD_STEP;
      // Paint met before the bead, coming from the glass: a sliver of the sail inside it. The far side of the cabin lies past the car's middle.
      else if (shown === 0 && first && first.point.x > 0) sliver += BEAD_STEP;
    }
    return { shown, sliver };
  });
}

describe("given the coupe's quarter window, whose rear edge rounds into its top", () => {
  it("when its chrome trim is looked at from the side along that edge, then the bead shows at one width all the way: no stub, no sliver, never covered by the sail", () => {
    const read = beadWidths(DRAWN);
    const widths = read.map(({ shown }) => shown);
    const said = widths.map((w) => (w * 1000).toFixed(1)).join(" ");
    expect(Math.min(...widths), said).toBeGreaterThan(BEAD_SHOWS[0]);
    expect(Math.max(...widths), said).toBeLessThanOrEqual(BEAD_SHOWS[1]);
    expect(Math.max(...read.map(({ sliver }) => sliver)), "paint between the glass and the bead").toBeLessThanOrEqual(BEAD_STEP);
    expect(Math.min(...beadWidths(DRAWN, { ...DRAWN, cPillar: { ...DRAWN.cPillar, pinch: undefined } }).map(({ shown }) => shown)), "control: a bead round a square window leaves the sail's line").toBeLessThanOrEqual(BEAD_SHOWS[0]);
  });
});

/** The front end of the bead's curve is read down columns this far apart (m), from the roof's edge to under the bead, over these z and y (m), by eyes level with it, over it and ahead of it. */
const BEAD_TOP = { z: [-0.72, -0.6], y: [1.15, 1.195] } as const;
const SLIT_STEP = 0.0015;
const EYES_OUTSIDE = [[2.2, 1.35, -1.5], [2.2, 1.9, -1.6], [3.2, 1.3, -0.9], [2.4, 1.4, 0.4]] as const;
/** A sight line that meets nothing on this side of this x (m) has passed the quarter window. */
const SEEN_PAST = 0.45;

/** In how many of those columns, read down off the paint of the roof or the sail, glass or the cabin is met before `trimmed`'s bead. */
function columnsPastBead(trimmed: BodyStyle): number {
  const body = new THREE.Mesh(makeChassisGeometry(DRAWN), new THREE.MeshBasicMaterial());
  const trim = new THREE.Mesh(makeBodyGlassTrim(trimmed, true).sideFrames, new THREE.MeshBasicMaterial());
  const parts = [body, trim, new THREE.Mesh(makeRearSideGlass(1, DRAWN), TWO_SIDED)];
  const ray = new THREE.Raycaster();
  let past = 0;
  for (const eye of EYES_OUTSIDE.map((at) => new THREE.Vector3(...at))) {
    for (let z: number = BEAD_TOP.z[0]; z <= BEAD_TOP.z[1]; z += SLIT_STEP) {
      for (let y: number = BEAD_TOP.y[1]; y >= BEAD_TOP.y[0]; y -= SLIT_STEP) {
        ray.set(eye, new THREE.Vector3(glassX(z, y, DRAWN), y, z).sub(eye).normalize());
        const first = ray.intersectObjects(parts, false)[0];
        // The cabin's floor and far side are the body's too: past the window's plane they are seen through a hole.
        if (first?.object === body && first.point.x > SEEN_PAST) continue;
        if (first?.object !== trim) past++;
        break;
      }
    }
  }
  return past;
}

/** Eyes that see the window from its inner side (m): the driver's head across the cabin and beside it, a passer-by's through the opposite window, high and level. */
const EYES_INSIDE = [[-0.36, 1.05, -0.15], [0.36, 1.05, -0.15], [-2.2, 1.35, -0.6], [-2.2, 1.05, -0.9]] as const;

/** How many sight lines from those eyes, a millimetre apart across the window's line, pass the coupe's quarter window: between its sail and, with `glazed`, its glass. */
function linesSeenThrough(glazed: boolean): number {
  const parts = [new THREE.Mesh(makeChassisGeometry(DRAWN), new THREE.MeshBasicMaterial())];
  if (glazed) parts.push(new THREE.Mesh(makeRearSideGlass(1, DRAWN), TWO_SIDED));
  const ray = new THREE.Raycaster();
  let through = 0;
  for (const eye of EYES_INSIDE.map((at) => new THREE.Vector3(...at))) {
    for (let u = 0.06; u < 0.97; u += 0.04) {
      for (let off = -0.015; off <= 0.01; off += 0.001) {
        const [z, y] = acrossWindowLine(u, off);
        ray.set(eye, new THREE.Vector3(glassX(z, y, DRAWN), y, z).sub(eye).normalize());
        if (!ray.intersectObjects(parts, false).some((hit) => hit.point.x > SEEN_PAST)) through++;
      }
    }
  }
  return through;
}

describe("given that curve's glass, its bead, the sail and the roof's edge", () => {
  it("when its front end is looked at from level, from over it and from ahead, then coming down off the paint the bead is met first: no slit onto the glass or into the cabin beside it", () => {
    expect(columnsPastBead(DRAWN)).toBe(0);
    expect(columnsPastBead({ ...DRAWN, cPillar: { ...DRAWN.cPillar, pinch: COUPE.cPillar!.pinch! + 0.04 } }), "control: a bead that turns down 4 cm ahead of the sail's front end").toBeGreaterThan(20);
  });

  it("when it is looked at from inside, from the driver's head and through the opposite window, then the glass reaches in behind the sail: no see-through line beside it, which the bead, seen from outside only, would not hide", () => {
    expect(linesSeenThrough(true)).toBe(0);
    expect(linesSeenThrough(false), "control: the window without its glass").toBeGreaterThan(300);
  });
});

/** A relief stroke may run this far (m) over the belt: the sill's own moulding. */
const STROKE_OVER_BELT = 0.015;
/** `style`'s side strokes with a point over the belt between the A-post's foot and the lid. */
const strokesOnGreenhouse = (style: BodyStyle): number =>
  style.details!.lines.filter(({ view, points }) => view === "side" && points.some(([z, y]) => z > style.boot.z0! && z < style.windshield.base[1] && y > beltY(z, style) + STROKE_OVER_BELT)).length;

describe("given the coupe's painted relief", () => {
  it("when its side strokes are read, then none lies over the belt: the window surrounds, posts and sail there are real edges, and a 4 mm texel stroke beside one reads as a sawtooth", () => {
    expect(strokesOnGreenhouse(COUPE)).toBe(0);
    const sailLine = { view: "side", points: [[-0.834, 1.148], [-1.148, 1.048], [-1.433, 0.934]], width: 0.016, depth: 0.0015, profile: "u", cavity: 0.3 } as const;
    expect(strokesOnGreenhouse({ ...COUPE, details: { ...COUPE.details!, lines: [...COUPE.details!.lines, sailLine] } }), "control: a stroke down the sail").toBe(1);
  });
});

/** The sail's end stands no further (m) than this over the deck beside the lid: under it, in fact, by its sink. */
const SAIL_END_OVER = 0.001;
/** The sail's end is read from this far (m) outboard of the lid's side edge: nearer in it climbs to the rear glass's corner. */
const SAIL_END_FROM = 0.035;

/** How far (m) `style`'s sail stands over the body's deck at its rear end, outboard of the lid's corner: every face of its end cap read, since a section folded over itself is filled above its own line. */
function sailEndOver(style: BodyStyle): number {
  const sail = sailOf(style);
  const chassis = makeChassisGeometry(style);
  const loft = new THREE.Mesh(chassis, TWO_SIDED);
  const loftVertices = loftOf(chassis).ring * loftOf(chassis).slices;
  const ray = new THREE.Raycaster();
  const index = sail.getIndex()!.array;
  const endZ = pointOf(sail, 0).z;
  let over = -Infinity;
  for (let t = 0; t < index.length; t += 3) {
    const corners = [0, 1, 2].map((k) => pointOf(sail, index[t + k]!));
    if (corners.some((p) => Math.abs(p.z - endZ) > 1e-6)) continue;
    for (const [k, a] of corners.entries()) {
      for (let share = 0; share <= 1; share += 0.125) {
        const p = a.clone().lerp(corners[(k + 1) % 3]!, share);
        if (p.x < LID.halfWidth! + SAIL_END_FROM) continue;
        ray.set(new THREE.Vector3(p.x, 2, p.z), DOWN);
        const deck = ray.intersectObject(loft).find((hit) => hit.face!.a < loftVertices)!;
        over = Math.max(over, p.y - deck.point.y);
      }
    }
  }
  return over;
}

/** The lid's side edge stands between these (m) over the quarter's rim beside it, and this far (m) in from it, along its whole length. */
const LID_SHUT = { over: [0.002, 0.0065], aside: [0.009, 0.012] } as const;

describe("given the coupe's boot lid and the body round it", () => {
  it("when the sail's rear end is read over the deck beside the lid, then it lies on it: no end wall stands there", () => {
    expect(sailEndOver(DRAWN)).toBeLessThanOrEqual(SAIL_END_OVER);
    expect(sailEndOver({ ...DRAWN, cPillar: { ...DRAWN.cPillar, flush: undefined } }), "control: a sail that is not laid down").toBeGreaterThan(0.01);
  });

  it("when the shut gap down the lid's side is read from the glass to the tail, then it keeps one width: the ducktail rises between the lid's side edges, not at them", () => {
    const lid = makeTrunkGeometry(COUPE);
    const body = makeChassisGeometry(DRAWN);
    const [lidLoft, bodyLoft] = [loftOf(lid), loftOf(body)];
    const [originY, originZ] = COUPE.boot.origin!;
    const off: string[] = [];
    for (let s = 0; s < lidLoft.slices; s++) {
      const edge = pointOf(lid, s * lidLoft.ring + (lid.userData.lidEdge as number)).add(new THREE.Vector3(0, originY, originZ));
      const rim = (slice: number) => pointOf(body, slice * bodyLoft.ring + bodyLoft.ring - 2);
      let k = 0;
      while (rim(k + 1).z < edge.z) k++;
      const beside = rim(k).lerp(rim(k + 1), (edge.z - rim(k).z) / (rim(k + 1).z - rim(k).z));
      const [over, aside] = [edge.y - beside.y, beside.x - edge.x];
      if (over < LID_SHUT.over[0] || over > LID_SHUT.over[1] || aside < LID_SHUT.aside[0] || aside > LID_SHUT.aside[1]) off.push(`z ${edge.z.toFixed(3)}: ${(over * 1000).toFixed(1)} mm over, ${(aside * 1000).toFixed(1)} mm in`);
    }
    expect(lidLoft.slices).toBeGreaterThan(8);
    expect(off.length, off.join("; ")).toBe(0);
    const tailTop = (geo: THREE.BufferGeometry) => Math.max(...Array.from({ length: loftOf(geo).ring }, (_, i) => pointOf(geo, (loftOf(geo).slices - 1) * loftOf(geo).ring + i).y));
    const { lip, ...bare } = LID;
    expect(tailTop(lid) - tailTop(makeTrunkGeometry({ ...COUPE, boot: bare })), "the ducktail's rise at the middle").toBeCloseTo(lip!.rise, 6);
  });
});

/** An arch lip's points stand at most this far (m) in from the body's rocker beside them: its return into the well is 3.5 cm deep. */
const LIP_FOOT_IN = 0.045;

/** How far (m) in from the rocker's x at its own station the deepest point of `style`'s arch lips stands. */
function lipFootIn(style: BodyStyle): number {
  const body = makeChassisGeometry(style);
  const { ring, slices } = loftOf(body);
  const lips = archLipGeometry(style, body)!;
  let deepest = -Infinity;
  for (let v = 0; v < lips.getAttribute("position").count; v++) {
    const p = pointOf(lips, v);
    let s = 0;
    while (s < slices - 1 && pointOf(body, s * ring).z < p.z) s++;
    deepest = Math.max(deepest, pointOf(body, s * ring + ring - 1 - ROCKER).x - Math.abs(p.x));
  }
  return deepest;
}

describe("given the coupe's arch lips", () => {
  it("when their feet are read against the sill, then none runs in under the floor pan", () => {
    expect(lipFootIn(DRAWN)).toBeLessThanOrEqual(LIP_FOOT_IN);
    expect(lipFootIn({ ...DRAWN, arch: { ...DRAWN.arch, feet: undefined } }), "control: feet seated on whatever lies there").toBeGreaterThan(0.3);
  });

  it("when the tones of their faces are read, then no face blends paint into the well's tone: on the way it passes bare steel, a pale strip at the sill's ends", () => {
    const blended = (style: BodyStyle): number => {
      const lips = archLipGeometry(style, makeChassisGeometry(style))!;
      const [tone, index] = [lips.userData.tone as Float32Array, lips.getIndex()!.array];
      let faces = 0;
      for (let t = 0; t < index.length; t += 3) if (tone[index[t]!] !== tone[index[t + 1]!] || tone[index[t]!] !== tone[index[t + 2]!]) faces++;
      return faces;
    };
    expect(blended(DRAWN)).toBe(0);
    expect(blended({ ...DRAWN, arch: { ...DRAWN.arch, lip: { ...DRAWN.arch.lip!, band: undefined } } }), "control: a lip whose edge is not split").toBeGreaterThan(50);
  });

  it("when its arch panels are cut, then moving their legs' points takes no face out of them: each holds as many as with its rings left alone", () => {
    const faces = (style: BodyStyle) => panelRegions(style, makeChassisGeometry(style)).filter((r) => r.kind === "arch").map((r) => r.tris.count);
    const [moved, plain] = [faces({ ...DRAWN }), faces({ ...DRAWN, arch: { ...DRAWN.arch, feet: undefined } })];
    expect(moved).toHaveLength(4);
    expect(firstMismatch(moved, plain)).toBeUndefined();
  });
});

/** The normals (°) of the quarter's top at each closed ring beside `style`'s lined boot hollow against the open ring's next to it, in `body` as given. */
function hollowEndTurns(style: BodyStyle, body: THREE.BufferGeometry): number[] {
  const { ring, slices } = loftOf(body);
  const cut = bootCut(style);
  const open = (s: number): boolean => s >= 0 && s < slices && bootCutAt(pointOf(body, s * ring).z, cut).open > 0;
  const normalOf = (v: number) => new THREE.Vector3().fromBufferAttribute(body.getAttribute("normal"), v);
  return Array.from({ length: slices }, (_, s) => s)
    .filter((s) => !open(s) && (open(s - 1) || open(s + 1)))
    .flatMap((s) => [1, ring - 2].map((point) => THREE.MathUtils.radToDeg(normalOf(s * ring + point).angleTo(normalOf((open(s - 1) ? s - 1 : s + 1) * ring + point)))));
}

describe("given the quarter's top where a lid's hollow ends", () => {
  it("when the coupe's shading there is read, then the closed ring shades as the open one beside it: no lit wedge at the lid's corner", () => {
    const body = makeChassisGeometry(DRAWN);
    const turns = hollowEndTurns(DRAWN, body);
    expect(turns.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...turns)).toBeLessThanOrEqual(0.1);
    const plain = body.clone();
    plain.computeVertexNormals();
    expect(Math.max(...hollowEndTurns(DRAWN, plain)), "control: the shared normals, bent by the hollow's wall").toBeGreaterThan(20);
  });

  it("when the sedan's and the police car's are read, whose lids fold down the tail, then they are the shared normals still: their paint cover, which saved scratches read, hangs on them", () => {
    for (const id of ["sedan", "police"] as const) {
      const body = makeChassisGeometry(drawnStyle(CAR_STYLES[id]));
      const plain = body.clone();
      plain.computeVertexNormals();
      expect(firstMismatch(body.getAttribute("normal").array, plain.getAttribute("normal").array), id).toBeUndefined();
    }
  });
});

/** The drawn sill's lower edge rises and falls this far (m) at most between the arches. */
const SILL_STRAY = 0.003;
/** A body strip's edges, 1 mm proud at its bends, stand at least this far (m) over the paint between them. */
const STRIP_CLEAR = 0.0002;
/** The sill turns in at most this far (m) under the rocker's edge. */
const SILL_TURN_MOST = 0.005;

/** The rocker's edge and the sill corner under it, [y, y] per loft ring of `style` between the wheel arches, right side. */
function sillOf(style: BodyStyle): [number, number][] {
  const body = makeChassisGeometry(style);
  const { ring, slices } = loftOf(body);
  const inside = style.dims.wheelbase / 2 - style.arch.radius;
  return Array.from({ length: slices }, (_, s) => [pointOf(body, s * ring + ring - 1 - ROCKER), pointOf(body, s * ring + ring - 2 - ROCKER)] as const)
    .filter(([rocker]) => Math.abs(rocker.z) < inside)
    .map(([rocker, corner]) => [rocker.y, corner.y]);
}

describe("given a car's sill between its wheel arches", () => {
  it("when the coupe's lower edge is read ring by ring, then it runs straight from arch to arch", () => {
    const stray = (style: BodyStyle): number => {
      const ys = sillOf(style).map(([rocker]) => rocker);
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(sillOf(DRAWN).length).toBeGreaterThan(10);
    expect(stray(DRAWN)).toBeLessThanOrEqual(SILL_STRAY);
    expect(stray(COUPE), "control: the traced floor's step under the door").toBeGreaterThan(0.01);
  });

  it("when the coupe's drawn sill is read, then it turns in within 5 mm under the rocker's edge: no strip of paint faces out under the side", () => {
    const deepest = (style: BodyStyle) => Math.max(...sillOf(style).map(([rocker, corner]) => rocker - corner));
    expect(deepest(DRAWN)).toBeLessThanOrEqual(SILL_TURN_MOST);
    expect(deepest({ ...DRAWN, sillTurn: undefined }), "control: the cage's turn").toBeGreaterThan(0.01);
  });

  it("when the coupe's body strips are read face by face, then each stands clear of the paint under it, to its ends", () => {
    const body = makeChassisGeometry(DRAWN);
    const strips = makeBodyChromeStrips(DRAWN, body)!;
    const index = strips.getIndex()!.array;
    let [read, least] = [0, Infinity];
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => pointOf(strips, index[t + k]!)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      for (const middle of [a.clone().add(b).add(c).divideScalar(3), a.clone().lerp(b, 0.5), b.clone().lerp(c, 0.5), c.clone().lerp(a, 0.5)]) {
        const side = Math.sign(middle.x);
        read++;
        least = Math.min(least, side * middle.x - loftSideX(body, side, middle.y, middle.z));
      }
    }
    expect(read).toBeGreaterThan(100);
    expect(least, `${(least * 1000).toFixed(2)} mm`).toBeGreaterThan(STRIP_CLEAR);
  });
});
