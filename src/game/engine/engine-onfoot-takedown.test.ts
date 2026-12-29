import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { FOOT_COP_COUNT, GRIP_SECONDS } from "../ai/openworld-crime/crime-constants.ts";
import { HOLD } from "../ai/openworld-crime/player-hold.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { PoseSmoothing } from "../present/civilian-anim-smoothing.ts";
import { type Capture, HEAD, newCapture, posed, TORSO } from "../present/civilian-anim.test-util.ts";
import { PARTS } from "../present/ragdoll-body.ts";
import { WALKER_SLOT } from "../present/ragdoll-pool.ts";
import { cellAt } from "../world/openworld/openworld-cells.test-util.ts";
import { CELL_STAY_S } from "./engine-onfoot-cell.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";

/** The cop sets out this far (m) from one who stands, and this far behind one who runs. */
const COMES_FROM_M = 5;
const CLOSE_BEHIND_M = 2.5;
/** He has run so long (s) and is at his pace. */
const AT_PACE_S = 1.2;

let rig: OnFootRig;
beforeAll(async () => {
  rig = await OnFootRig.boot("#scene=openworld&seed=7");
  rig.run(1);
}, 120_000);
afterAll(() => rig.dispose());

const law = () => rig.engine["openWorld"]["law"]!["scene"];
const hold = () => law().foot.players[0]!.hold;

/** From `p` to the surface of part `part` of `body` (m), negative inside it. */
function clearOf(body: Capture, part: number, p: THREE.Vector3): number {
  const [hx, hy, hz] = PARTS[part]!.h;
  const at = p.clone().sub(body.centres[part]!).applyQuaternion(body.turns[part]!.clone().invert());
  const x = Math.abs(at.x) - hx;
  const y = Math.abs(at.y) - hy;
  const z = Math.abs(at.z) - hz;
  return hypot3(Math.max(0, x), Math.max(0, y), Math.max(0, z)) + Math.min(0, Math.max(x, y, z));
}

/** The player's and a cop's parts, frame by frame, as they are drawn. */
class Drawn {
  private readonly smoothing = new PoseSmoothing(FOOT_COP_COUNT + 1);
  private stamp = 0;

  step(): void {
    rig.run(FRAME);
    this.smoothing.begin(++this.stamp, FRAME);
  }

  cop(cop: number): Capture {
    const { x, feetY, z, yaw, stride, speed, activity, activityClock, activityLeft, look } = law().copPoses;
    return posed({ x: x[cop]!, y: feetY[cop]!, z: z[cop]!, yaw: yaw[cop]!, stride: stride[cop]!, speed: speed[cop]!, activity: activity[cop]!, clock: activityClock[cop]!, left: activityLeft[cop]!, variant: look[cop]! }, this.smoothing, cop);
  }

  player(): Capture {
    const figure = rig.engine["onFoot"].interact.figure();
    if (figure !== null) return posed({ ...figure, y: figure.feetY }, this.smoothing, FOOT_COP_COUNT);
    const body = newCapture();
    for (const [part, { cur }] of PARTS.map((_, at) => [at, rig.engine["ragdolls"]["dolls"][WALKER_SLOT]!] as const)) {
      const o = 7 * part;
      body.centres[part]!.set(cur[o]!, cur[o + 1]!, cur[o + 2]!);
      body.turns[part]!.set(cur[o + 3]!, cur[o + 4]!, cur[o + 5]!, cur[o + 6]!);
    }
    return body;
  }
}

/** He is on foot in a fresh city, facing `yaw`. */
function onFootFacing(yaw: number): void {
  rig.freshAtWheel();
  rig.engine["openWorld"].restart();
  rig.run(1);
  rig.getOut();
  const { x, z } = rig.torso();
  rig.standAt(x, z, yaw);
}

/** The police are after him, the first cop `metres` off the way `bearing`. */
function chased(bearing: number, metres: number): number {
  law().playerFought(rig.engine["openWorld"]["seconds"]);
  rig.run(FRAME);
  const { table, players, walkers } = law().foot;
  const cop = table.copAt(players[0]!.openCase, 0);
  expect(cop, "control: a cop is after him").toBeGreaterThanOrEqual(0);
  const { x, z } = rig.torso();
  walkers.halt(cop);
  walkers.place(cop, x + Math.sin(bearing) * metres, z + Math.cos(bearing) * metres);
  return cop;
}

/** Frames until `ready` or `seconds` are over. */
function until(drawn: Drawn, seconds: number, ready: () => boolean): void {
  for (let t = 0; t < seconds && !ready(); t += FRAME) drawn.step();
}

describe("given the player on foot in the open world, who has not moved since he turned, and a cop who comes for him", () => {
  // mutation: sed -i 's/ : detSin(place.heading);/ : facingX[actor]!;/; s/ : detCos(place.heading);/ : facingZ[actor]!;/' src/game/engine/engine-openworld-law.ts
  it.each([0, Math.PI / 2, Math.PI, -Math.PI / 2])("when he faces %f rad and the cop comes at him from the front, then the cop has him from behind the way he faces, their heads never nearer than 0.35 m till the cuffs are on", (yaw) => {
    onFootFacing(yaw);
    chased(yaw, COMES_FROM_M);
    const drawn = new Drawn();
    until(drawn, 8, () => hold().gripAt[0] !== Infinity);
    const cop = hold().hands[0]!;
    expect(cop, "a cop has him").toBeGreaterThanOrEqual(0);
    let least = Infinity;
    for (let t = 0; t < 2 * GRIP_SECONDS; t += FRAME) {
      drawn.step();
      least = Math.min(least, drawn.cop(cop).centres[HEAD]!.distanceTo(drawn.player().centres[HEAD]!));
    }
    const { x, z } = law().copPoses;
    const me = rig.torso();
    const { facing } = rig.walker();
    expect((x[cop]! - me.x) * Math.sin(facing) + (z[cop]! - me.z) * Math.cos(facing), "the cop ahead of him (m)").toBeLessThan(-0.3);
    expect(least, "head to head (m)").toBeGreaterThan(0.35);
  });

  // mutation: sed -i 's/actorDoes: (actor, out) => extra.actorDoes(actor, out)/actorDoes: () => {}/' src/game/engine/engine-openworld.ts
  it("when a cop has him and he pushes, then he is loose of him; when he does nothing he is not", () => {
    onFootFacing(0);
    chased(0, COMES_FROM_M);
    const drawn = new Drawn();
    until(drawn, 8, () => hold().gripAt[0] !== Infinity);
    until(drawn, 2, () => hold().kind === HOLD.none);
    expect(hold().kind, "control: he stands still").toBe(HOLD.standing);
    rig.engine["keys"].add("KeyW");
    until(drawn, 2, () => hold().kind === HOLD.none);
    rig.engine["keys"].clear();
    expect(hold().kind, "he pushed").toBe(HOLD.none);
  });
});

describe("given the player on foot in the open world, cuffed by a cop", () => {
  /** He stood still for a cop who came for him, and is in cuffs. */
  function cuffed(): void {
    onFootFacing(0);
    chased(0, COMES_FROM_M);
    const drawn = new Drawn();
    until(drawn, 25, () => rig.phase() === "arrested");
    expect(rig.phase(), "control: he is arrested").toBe("arrested");
    until(drawn, 1, () => false);
  }

  // mutation: sed -i 's/^    if (was < LIMP_SECONDS \&\& this.outFor >= LIMP_SECONDS) this.host.blackOut();/    void was;/' src/game/engine/engine-onfoot.ts
  it("when the arrest cannot be finished, then his cop's blow lays him limp for about a second, half a second later the screen is black, he comes to in a cell, the screen clears, and he walks again", () => {
    cuffed();
    const player = law().foot.players[0]!;
    const black = () => rig.engine["blackout"].black;
    expect(player.knockOut(rig.engine["openWorld"]["seconds"]), "control: the law ends it so").toBe(true);
    const at: Record<string, number> = {};
    for (let t = FRAME; t < 4; t += FRAME) {
      rig.run(FRAME);
      if (!rig.walker().up) at["limp"] ??= t;
      if (black() > 0) at["darkens"] ??= t;
      if (black() === 1) at["black"] ??= t;
      if (rig.engine["onFoot"]["cell"].index >= 0) at["cell"] ??= t;
      if (at["cell"] !== undefined && black() === 0) at["clear"] ??= t;
    }
    expect(at["limp"], "limp (s)").toBeLessThan(0.2);
    expect(at["darkens"], "the screen begins to go").toBeCloseTo(1, 0);
    expect(at["black"]! - at["darkens"]!, "in half a second").toBeCloseTo(0.5, 1);
    expect(at["cell"], "he is put in the cell when nothing shows").toBeGreaterThanOrEqual(at["black"]!);
    expect(at["clear"], "clear again").toBeLessThan(3.5);
    until(new Drawn(), CELL_STAY_S + 4, () => rig.phase() === "onFoot");
    expect(rig.phase(), "his controls").toBe("onFoot");
    expect(rig.engine["onFoot"].armed(), "his hands are his own").toBe(true);
    const from = rig.torso().clone();
    rig.hold("KeyW", 1);
    rig.hold("KeyS", 1);
    expect(rig.torso().distanceTo(from), "he walks (m)").toBeGreaterThan(0.1);
  });
});

describe("given the player on foot in the open world, whom the law sets down in a cell across the city", () => {
  /** The law's two ways there: a cop's blow, and a finished arrest. */
  const WAYS = [
    { it: "his cop has struck him down", go: () => law().foot.players[0]!.knockOut(rig.engine["openWorld"]["seconds"]) },
    { it: "he was brought there", go: () => {
      const { doorX, doorZ } = rig.engine["openWorld"]["map"]!.places.find((place) => place.cells !== undefined)!;
      rig.engine["openWorld"]["ports"].law!.footArrest.delivered(doorX, doorZ, 0);
      expect(rig.engine["veilBlack"], "black the same frame").toBe(1);
    } },
  ];

  // mutation: sed -i 's/^    return this.isOut || this.arrivingFor < ARRIVE_SECONDS;/    return this.isOut;/; s/^    if (this.isBlind) this.cam.cut();/    void 0;/' src/game/engine/engine-onfoot.ts
  it.each(WAYS)("when $it, then from the first moment the black is not whole his view stands in that cell, its room built round it", ({ go }) => {
    onFootFacing(0);
    chased(0, COMES_FROM_M);
    until(new Drawn(), 25, () => rig.phase() === "arrested");
    go();
    const { onFoot, camera, openWorld } = { onFoot: rig.engine["onFoot"], camera: rig.engine["camera"], openWorld: rig.engine["openWorld"] };
    const { cells } = openWorld["station"]!;
    let covered = 0;
    let seen = 0;
    let wrong = 0;
    for (let t = 0; t < 4; t += FRAME) {
      const cell = onFoot["cell"].index;
      rig.run(FRAME);
      if (cell < 0) continue;
      if (rig.engine["veilBlack"] === 1) {
        covered++;
        continue;
      }
      seen++;
      const { x, z } = camera.position;
      if (cellAt(cells, x, z) !== cell || !openWorld.isRoomBuilt(x, z)) wrong++;
    }
    expect(covered, "control: frames of black in the cell").toBeGreaterThan(0);
    expect(covered * FRAME, "and it lifts soon (s)").toBeLessThan(0.5);
    expect(seen, "control: frames he sees it").toBeGreaterThan(60);
    expect(wrong, "frames he sees anything else").toBe(0);
  });
});

describe("given a player a cop has hold of", () => {
  // mutation: sed -i '/^    if (seat.carIndex >= 0) seat.carIndex = 0;$/{n;s/this.held(false);/void 0;/}' src/game/engine/engine-onfoot.ts
  it.each(["stands", "lies"])("when he leaves the room while he %s in the cop's hands, then nobody has him and he walks", (how) => {
    onFootFacing(0);
    const onFoot = rig.engine["onFoot"];
    if (how === "lies") rig.engine["ragdolls"].strikeWalker(WALKER_SLOT, rig.torso(), new THREE.Vector3(0, 0, 1), 3);
    onFoot.held(true);
    rig.run(0.5);
    rig.engine["keys"].add("KeyW");
    rig.run(0.5);
    const held = rig.torso().clone();
    onFoot.leaveRoom();
    rig.run(6);
    rig.engine["keys"].clear();
    expect(onFoot["isHeld"], "held").toBe(false);
    expect(rig.torso().distanceTo(held), "he walks off (m)").toBeGreaterThan(3);
  });
});

describe("given the player on foot in the open world who runs with a cop close behind him", () => {
  // mutation: sed -i 's/fells: (actor, vx, vy, vz) => extra.fells(actor, vx, vy, vz)/fells: () => {}/' src/game/engine/engine-openworld.ts
  it("when the cop dives at him, then he goes down, and neither the cop's head in the dive nor his knees after it are in the player's head or trunk", () => {
    onFootFacing(0);
    rig.engine["keys"].add("KeyW");
    rig.run(AT_PACE_S);
    chased(rig.walker().facing + Math.PI, CLOSE_BEHIND_M);
    const drawn = new Drawn();
    until(drawn, 6, () => hold().kind !== HOLD.none);
    rig.engine["keys"].clear();
    const cop = hold().hands[0]!;
    expect(cop, "control: he has him").toBeGreaterThanOrEqual(0);
    let lay = 0;
    let head = Infinity;
    let body = Infinity;
    for (let t = 0; t < 4; t += FRAME) {
      drawn.step();
      const [his, mine] = [drawn.cop(cop), drawn.player()];
      if (!rig.walker().up) lay += FRAME;
      head = Math.min(head, clearOf(mine, TORSO, his.centres[HEAD]!), his.centres[HEAD]!.distanceTo(mine.centres[HEAD]!));
      for (let part = 6; part < PARTS.length; part++) body = Math.min(body, clearOf(mine, TORSO, his.centres[part]!), clearOf(his, part, mine.centres[HEAD]!));
    }
    expect(lay, "seconds he lay").toBeGreaterThan(3);
    expect(head, "the cop's head from his trunk and his head (m)").toBeGreaterThan(0.25);
    expect(body, "the cop's legs from his trunk and his head (m)").toBeGreaterThan(0.03);
  });
});
