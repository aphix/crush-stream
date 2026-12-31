import { describe, expect, it } from "vitest";
import "../kernel/rapier-node.test-util.ts";
import { loadRapier } from "../kernel/rapier.ts";
import { colliderSolids, courseSolids } from "../present/ragdoll-solids.ts";
import { isFlight } from "./stairs.ts";
import { Mesher } from "../present/track-mesh.ts";
import { addWalls } from "../present/track-structures.ts";
import { PREFAB_IDS, PREFABS, type PrefabId } from "./catalog.ts";
import { PREFAB } from "./constants.ts";
import { BAND, gap, meshGap, pieceGrid, prefabGap, triangles, type P3 } from "./collider-drawn.test-util.ts";
import { placeProps, propColliders, solidsOf } from "./placements.ts";
import { Track } from "./track.ts";
import { parseTrack } from "./track-schema.ts";
import { wallColliders } from "./track-sections.ts";
import { OFF_MENU, TRACKS } from "./tracks/index.ts";
import { must } from "../kernel/must.test-util.ts";
import { detAtan2, detCos, detSin, hypot2 } from "../kernel/physics-core.js";

/**
 * What a car meets is what is drawn, in both directions: a collider standing out of the drawn shape is a wall you hit in the
 * air ("out"), drawn shape standing out of its collider is a wall you drive into ("in"). Three things are held to the drawn
 * art: the race walls against `addWalls`' triangles on every course (`WALL_IN`: the notch a bend leaves at the far corner
 * between two boxes the miter fills; `WALL_OUT`: a level box's top over the drawn top at the low end of a climbing piece,
 * `WALL_STEP`), every solid and knock prop piece against the very geometry `prefabParts` draws (each kind's own `KIND_TOL`, both
 * ways; "out" only in the car band `BAND` over the prop's foot and never counting drawn parts under the ground, a piece's faces
 * inside the others of its prop, or a surface's own interior), and the cosmetic Rapier world's solids against the colliders the
 * cars meet (built from the same list, to the millimetre).
 */
const WALL_IN = 0.07;
const WALL_OUT = 0.13;
/** Rapier solids are built from the colliders themselves: only float noise may separate them. */
const SAME = 1e-9;

/**
 * The most (m) a kind's colliders stand off its drawn shape, either way: what the kind's pieces measure (`prefabGap`), up to the
 * next centimetre, and what bounds it. A kind with no entry is held to 0 until it has measured. What one more piece would buy,
 * measured: the tree's first crown step in two, 0.22 → 0.20 (the second step then limits); the rock's top ring in two, 0.36 →
 * 0.35; the palm's first drum in two, 0.29 → 0.21 (the second drum then limits); the monument's arms at 1.5 slices per metre of tip radius, 0.26 → 0.077 (333 pieces for 138); at 2, 0.058 (423).
 */
const KIND_TOL: Partial<Record<PrefabId, number>> = {
  // A cone's three stacked solids against its taper.
  cone: 0.08,
  // A circle round the drum's corners (the drawn drum has fewer sides).
  "tyre-stack": 0.09,
  // Straps and a frame proud of a box.
  "hay-bale": 0.02,
  crate: 0.03,
  // The jersey profile's slope against three steps.
  "barrier-block": 0.09,
  // A U in three boxes: its ends sweep back in a curve, and each end box's inner rear corner stands off it.
  "muscle-bumper": 0.1,
  // A lathed tyre's rounded shoulders and lugs against a cylinder of its radius and width.
  "monster-wheel": 0.06,
  "car-wheel": 0.04,
  // An irregular dome against four rings: the top ring's corners.
  rock: 0.36,
  // A hexagonal crown's corners and flats against one circle per step, halfway between them.
  tree: 0.22,
  // A roof slab over its walls.
  building: 0.08,
  stucco: 0.08,
  grandstand: 0.01,
  billboard: 0.01,
  lamp: 0.02,
  // The knockable furniture (`KNOCKABLE`): a bin's taper 0.02 m and its 14 sides; a news box's window plates proud 0.01 m; a bench's boxes as drawn; a bike rack's wheel slabs, frame plane and
  // staple against a bicycle's rods and rings, the handlebar's end 0.2 m off the frame's plane; the pavilion's 16-sided floor and fascia inside their circles, its roof's cone in one circle over its first 0.15 m.
  "litter-bin": 0.03,
  "news-box": 0.02,
  "park-bench": 0.02,
  "bike-rack": 0.3,
  pavilion: 0.06,
  // A folding chair's open frame in two boxes: the armrests stand 0.198 m out of them, the air between the legs is 0.194 m deep.
  "lawn-chair": 0.2,
  // Three thin legs in one circle, 0.188 m of air between them; the lid hung beside the bowl stands 0.102 m over it.
  "party-grill": 0.19,
  // Ketchup and mustard stand 0.15 m on the board.
  "party-table": 0.15,
  // The box's front runs in line with its woofers, 0.03 m before the drawn one.
  "party-speaker": 0.03,
  // The parasol's cone in one circle over its lower half.
  "cafe-set": 0.15,
  // Boxes as drawn: float noise only.
  "bus-shelter": 0.001,
  // A fence section's one box over its two rails and three posts: the box's sides and ends stand up to a rail's gap (0.14 m) off the drawn tube.
  "hoop-fence": 0.15,
  // The street kit's posts: 8-sided shafts inside their circles, a bollard's cap narrowing 0.01 m, a hydrant's circle a hand outside its barrel, a meter's cap narrowing 0.02 m.
  bollard: 0.03,
  hydrant: 0.06,
  // The same shaft, a hand wider.
  "utility-pole": 0.015,
  "parking-meter": 0.03,
  "street-sign": 0.02,
  "bus-stop-sign": 0.02,
  // The acorn lamp's 8-sided posts and 12-sided globe inside their circles.
  "acorn-lamp": 0.02,
  // The star's arms in boxes as wide as the arm is at their middle, and the five-sided spire in three circles.
  monument: 0.08,
  // The leaning trunk in three drums, each bounding its slice of the lean.
  palm: 0.29,
  wall: 0.03,
  dumpster: 0.09,
  // The shaft's taper over the first slice's foot.
  obelisk: 0.01,
  // The round parts' 64 sides inside their circles.
  capitol: 0.03,
  marble: 0.01,
  // The panes standing proud of the walls; the columns' 16 sides inside their circles.
  "white-house": 0.05,
  // The water a centimetre over the rim.
  fountain: 0.02,
  fence: 0.01,
  // The water a centimetre over the stone, so the pools read brim-full.
  "reflecting-pool": 0.02,
  basin: 0.02,
  lincoln: 0.01,
  // The water a centimetre over the rim.
  "capitol-pool": 0.02,
  // Bricks drawn and bounded alike.
  "grant-memorial": 0.01,
  "peace-monument": 0.01,
  "garfield-monument": 0.01,
  // Bricks drawn and bounded alike.
  plaza: 0.01,
  // The pole's 12 sides inside its circle; the canton standing proud of the stripes.
  flagpole: 0.01,
  // The 64-sided plinth's flats inside its circle (0.0198 measured).
  "cooling-tower": 0.02,
  // The 24-sided footing's corners are the ring's points: float noise only.
  smokestack: 0.001,
  // A flat sprite stands in the middle of its thick collider: the box's faces are half its depth off the drawn quad.
  "asset-standee": 0.51,
  "asset-cross-solid": 0.51,
  // The solid box is the drawn box: float noise only.
  "asset-box-solid": 0.001,
};

const COURSES = [...TRACKS, ...OFF_MENU].map((json) => ({ id: parseTrack(json).id, json }));

describe("given each course's drawn race walls and the wall colliders the cars hit", () => {
  for (const course of COURSES) {
    const track = new Track(course.json);
    const pieces = wallColliders(track);
    const m = new Mesher();
    const ground = track.ground();
    for (const p of track.paths()) if (p.wallL.includes(1) || p.wallR.includes(1)) addWalls(m, p, ground, track.json.road.wallHeight);
    const tris = triangles(m.geometry(false));
    if (pieces.length === 0) continue;

    it(`when every vertex of the ${course.id} course's drawn walls is measured against the colliders, then none stands more than ${WALL_IN} m out of them`, () => {
      let worst = { d: 0, at: "" };
      const near = pieceGrid(pieces, WALL_IN);
      for (let i = 0; i < tris.length; i += 3) {
        let d = Infinity;
        for (const c of near(tris[i]!, tris[i + 2]!)) if (hypot2(c.x - tris[i]!, c.z - tris[i + 2]!) < c.r + WALL_IN) d = Math.min(d, gap(c, tris[i]!, tris[i + 1]!, tris[i + 2]!));
        if (d !== Infinity && d > worst.d) worst = { d, at: `(${tris[i]!.toFixed(2)}, ${tris[i + 1]!.toFixed(2)}, ${tris[i + 2]!.toFixed(2)})` };
      }
      expect(worst.d, `a drawn wall vertex at ${worst.at} is ${worst.d.toFixed(3)} m outside every collider`).toBeLessThanOrEqual(WALL_IN);
    });

    it(`when points over the faces of the ${course.id} course's wall colliders are measured against the drawn walls, then none stands more than ${WALL_OUT} m off them`, () => {
      let worst = { d: 0, at: "" };
      for (const [j, c] of pieces.entries()) {
        const sn = detSin(c.yaw);
        const cs = detCos(c.yaw);
        const at = (u: number, w: number, y: number): P3 => [c.x + u * cs + w * sn, y, c.z - u * sn + w * cs];
        // Both faces at three heights and the top's middle, over the piece's two ends and its middle.
        for (const w of [-c.hz, 0, c.hz]) {
          for (const [u, y] of [[-c.hx, c.base + 0.3], [-c.hx, (c.base + c.top) / 2], [-c.hx, c.top], [c.hx, c.base + 0.3], [c.hx, (c.base + c.top) / 2], [c.hx, c.top], [0, c.top]] as const) {
            const [x, yy, z] = at(u, w, y);
            const d = meshGap(tris, x, yy, z, WALL_OUT + 0.5);
            if (d > worst.d) worst = { d, at: `piece ${j} (${x.toFixed(2)}, ${yy.toFixed(2)}, ${z.toFixed(2)})` };
          }
        }
      }
      expect(worst.d, `a wall collider point at ${worst.at} is ${worst.d.toFixed(3)} m off the drawn wall`).toBeLessThanOrEqual(WALL_OUT);
    });
  }
});

describe("given every solid and knock prop kind at scale 1: the colliders the game meets, and the shape drawn for it", () => {
  for (const id of PREFAB_IDS) {
    // The open world's invisible wall and roof slab draw nothing themselves: the building does (`openworld-ways-up.test.ts` holds the slabs to its roofs).
    if (PREFABS[id].body === "none" || id === PREFAB.invisibleWall || id === PREFAB.roofSlab) continue;
    const { pieces, inward, outward } = prefabGap(id);
    const tol = KIND_TOL[id] ?? 0;

    it(`when the ${id}'s drawn points are measured against its ${pieces} collider pieces, then none stands more than ${tol} m out of them`, () => {
      expect(inward.d, `the ${id} is drawn ${inward.d.toFixed(3)} m outside its colliders at ${inward.at}`).toBeLessThanOrEqual(tol);
    });

    it(`when points over the faces of the ${id}'s collider pieces, up to ${BAND} m, are measured against the drawn shape, then none stands more than ${tol} m off it`, () => {
      expect(outward.d, `a ${id} collider point at ${outward.at} is ${outward.d.toFixed(3)} m off the drawn shape`).toBeLessThanOrEqual(tol);
    });
  }
});

/**
 * A prop stretched unevenly is not its scale-1 self: a circle collider under x and z scales that differ is an ellipse. The Mall's basin (320 x 96 m) had a circle of r 160 m under the drawn 160 x 48 m ellipse:
 * 56 300 m2 of invisible 0.5 m wall, which ended a survival run. Each placed solid or knock prop whose scales differ is measured as placed, the scallops of its circles inside the curve its only gap.
 */
const STRETCHED_TOL = 0.15;

describe("given every solid and knock prop a course places at uneven scales, as placed", () => {
  const stretched = new Map<string, { id: PrefabId; scale: [number, number, number] }>();
  for (const course of COURSES) {
    for (const p of placeProps(new Track(course.json))) {
      if (PREFABS[p.prefab].body === "none" || (p.sx === p.sy && p.sy === p.sz)) continue;
      stretched.set(`${p.prefab} ${p.sx.toFixed(3)} ${p.sy.toFixed(3)} ${p.sz.toFixed(3)}`, { id: p.prefab, scale: [p.sx, p.sy, p.sz] });
    }
  }
  for (const [key, { id, scale }] of stretched) {
    if (!PREFABS[id].collider.some((c) => c.kind === "circle") || scale[0] === scale[2]) continue;
    const { inward, outward } = prefabGap(id, scale);
    const tol = (KIND_TOL[id] ?? 0) + STRETCHED_TOL;

    it(`when a ${key} (scale x y z) is measured as placed, then its drawn points stand no more than ${tol} m out of its colliders and its collider faces no more than ${tol} m off the drawn shape`, () => {
      expect(inward.d, `the ${id} is drawn ${inward.d.toFixed(3)} m outside its colliders at ${inward.at}`).toBeLessThanOrEqual(tol);
      expect(outward.d, `a ${id} collider point at ${outward.at} is ${outward.d.toFixed(3)} m off the drawn shape`).toBeLessThanOrEqual(tol);
    });
  }
  it("when the courses' placements are scanned, then at least one circle-collider prop stretched unevenly is measured (the Mall's basin): the rows above are not empty", () => {
    expect([...stretched.values()].some((s) => PREFABS[s.id].collider.some((c) => c.kind === "circle") && s.scale[0] !== s.scale[2]), "no stretched circle prop in any course").toBeTruthy();
  });
});

describe("given the colliders the cars meet and the solids the cosmetic Rapier world builds from them", () => {
  for (const course of COURSES) {
    it(`when the ${course.id} course's Rapier solids are built, then each is the very box or cylinder of a wall piece or a prop piece, at its place`, async () => {
      const R = await loadRapier();
      const track = new Track(course.json);
      const placed = placeProps(track);
      const walls = wallColliders(track);
      const colliders = [...walls, ...propColliders(placed).filter((c) => c.body === "solid")];
      const solids = courseSolids(track, placed);
      expect(solids.length, `${solids.length} solids for ${colliders.length} colliders`).toBeGreaterThanOrEqual(colliders.length);
      for (const [k, c] of colliders.entries()) {
        if (k >= walls.length && isFlight(c, placed)) {
          expect(solids[k]!.make(R), `solid ${k} is a flight's block: it makes nothing, its treads stand instead`).toBeNull();
          continue;
        }
        const desc = solids[k]!.make(R)!;
        const h = (c.top - c.base) / 2;
        const t = desc.translation;
        expect(Math.abs(t.x - c.x) < SAME && Math.abs(t.y - (c.base + h)) < SAME && Math.abs(t.z - c.z) < SAME, `solid ${k} stands at (${t.x}, ${t.y}, ${t.z}), its collider at (${c.x}, ${c.base + h}, ${c.z})`).toBeTruthy();
        const s = desc.shape;
        if (c.kind === "circle") {
          must(s instanceof R.Cylinder, `solid ${k} is a cylinder`);
          expect(Math.abs(s.radius - c.r) < SAME && Math.abs(s.halfHeight - h) < SAME, `solid ${k}: cylinder ${s.radius} × ${s.halfHeight}, collider ${c.r} × ${h}`).toBeTruthy();
        } else {
          must(s instanceof R.Cuboid, `solid ${k} is a box`);
          expect(Math.abs(s.halfExtents.x - c.hx) < SAME && Math.abs(s.halfExtents.y - h) < SAME && Math.abs(s.halfExtents.z - c.hz) < SAME, `solid ${k}: box ${JSON.stringify(s.halfExtents)}, collider ${c.hx} × ${h} × ${c.hz}`).toBeTruthy();
          const turn = 2 * detAtan2(desc.rotation.y, desc.rotation.w) - c.yaw;
          expect(Math.abs(detSin(turn)) < 1e-6 && detCos(turn) > 0, `solid ${k} is turned ${turn} rad off its collider`).toBeTruthy();
        }
      }
    });
  }
});

describe("given the cosmetic Rapier solids built for a prop's collider pieces", () => {
  it("when the solids are built from a prop whose pieces are all knock pieces, then none of them is built (a knocked prop is a body of its own)", () => {
    const pieces = propColliders([{ prefab: "cone", x: 0, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 1 }]);
    expect(pieces.length).toBe(3);
    expect(colliderSolids(solidsOf([], pieces), [])).toHaveLength(0);
  });
});
