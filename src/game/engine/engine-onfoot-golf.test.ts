import * as THREE from "three";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { NEWS } from "../ai/civilians/civilian-constants.ts";
import { ownerPlayer } from "../ai/civilians/dog-table.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { driverLook } from "../present/driver-look.ts";
import { EFFECT } from "../present/effect-synth.ts";
import { HELD } from "../world/openworld/held-items.ts";
import { roofPoint } from "../world/openworld/openworld-roofs.ts";
import { HOLES, TEES } from "../world/openworld/roof-range.ts";
import { blankPad, PAD_BUTTON } from "../vehicle/gamepad.ts";
import { FRAME, OnFootRig } from "./engine-onfoot.test-util.ts";
import { HEAD_GRACE_SECONDS } from "./engine-openworld-grace.ts";
import type { OpenWorldGolf } from "./openworld-golf.ts";

const LINK = "#scene=openworld&seed=beef";
/** Longer (s) than a swing takes to meet the ball, and shorter than that ball takes to come down. */
const STRUCK_S = 0.4;

describe("given the real engine in the open world, its player up at the driving range", () => {
  let rig: OnFootRig;
  const golf = (): OpenWorldGolf => rig.engine["openWorld"]["golf"]!;
  const hud = () => rig.engine["onFoot"].hud()!;

  /** He stands at (x, z) on the floor `y` m up with thing `held` in his hand. */
  function standAt(x: number, y: number, z: number, held: number): void {
    if (rig.phase() !== "onFoot") rig.getOut();
    const ragdolls = rig.engine["ragdolls"];
    ragdolls.stopWalker();
    ragdolls.startWalker(new THREE.Vector3(x, y, z), 0, { cop: false, look: driverLook(1, 0) });
    if (held === HELD.none) rig.engine["onFoot"].hands.clear();
    else rig.engine["onFoot"].hands.take(held);
    rig.run(0.5);
  }

  /** Where the head of the club in his hand is drawn. */
  function clubHead(): THREE.Vector3 {
    const club = new THREE.Matrix4();
    expect(rig.engine["poseOwnThing"](club), "control: it is drawn in his hand").toBe(true);
    return new THREE.Vector3(0, 0.9, 0).applyMatrix4(club);
  }

  /** On the first mat, beside its ball. */
  const onMat = (): void => standAt(golf().tees[0]! + 0.7, golf().tees[1]!, golf().tees[2]!, HELD.golfClub);

  /** He holds fire for `seconds` and lets go: how fast (m/s) the ball he strikes is on its way, 0 for none. */
  function swing(seconds: number): number {
    const { arms } = rig.engine["onFoot"];
    golf().state.fill(0);
    arms.press();
    rig.run(seconds);
    arms.release();
    rig.run(STRUCK_S);
    const ball = golf().state.findIndex((state, at) => state !== 0 && ownerPlayer(golf()["golfer"][at]!) >= 0);
    return ball < 0 ? 0 : hypot3(golf().vx[ball]!, golf().vy[ball]!, golf().vz[ball]!);
  }

  beforeAll(async () => {
    rig = await OnFootRig.boot(LINK);
    rig.run(1);
  }, 120_000);
  beforeEach(() => rig.freshAtWheel());
  afterAll(() => rig.dispose());

  it("when he stands by the bag, then he is offered a club and has it in his hand, and there is another in the bag", () => {
    const { bag } = golf();
    for (const time of ["the first", "the next"]) {
      standAt(bag.x, golf().tees[1]!, bag.z - 0.6, HELD.none);
      expect(hud().act?.text, time).toBe("Pick up the golf club");
      rig.press("KeyE");
      rig.run(2 * FRAME);
      expect(rig.engine["onFoot"].hands.held, time).toBe(HELD.golfClub);
    }
  });

  it("when he winds up on a mat and lets go, then the ball flies, the harder the longer he held it", () => {
    onMat();
    expect(hud().thing?.use, "what the control does there").toBe("Tee off");
    const weak = swing(0.4);
    rig.run(2);
    const strong = swing(1.05);
    expect(weak, "a short hold (m/s)").toBeGreaterThan(10);
    expect(strong, "nearly the longest (m/s)").toBeGreaterThan(weak + 12);
  });

  /** The one-shots heard while `act` runs, one after the other. */
  function heardWhile(act: () => void): { kind: number; strength: number }[] {
    const ear = vi.spyOn(rig.engine["audioEffects"], "cityEffect").mockImplementation(() => {});
    try {
      act();
      return ear.mock.calls.map(([kind, strength]) => ({ kind, strength })).filter(({ kind }) => kind === EFFECT.whoosh || kind === EFFECT.clubStrike || kind === EFFECT.smack);
    } finally {
      ear.mockRestore();
    }
  }

  it("when he drives a ball, then his club is heard and then the strike, the louder the harder; swung away from the balls it is heard alone", () => {
    onMat();
    rig.engine["openWorld"]["golf"]!.frame = () => {};
    try {
      const weak = heardWhile(() => swing(0.4));
      rig.run(2);
      const strong = heardWhile(() => swing(1.05));
      expect(weak.map(({ kind }) => kind).join(), "a drive").toBe(`${EFFECT.whoosh},${EFFECT.clubStrike}`);
      expect(strong[1]!.strength, "a hard one").toBeGreaterThan(1.3 * weak[1]!.strength);
      standAt(golf().bag.x, golf().tees[1]!, golf().bag.z + 2, HELD.golfClub);
      expect(heardWhile(() => swing(0.1)).map(({ kind }) => kind).join(), "at nothing").toBe(`${EFFECT.whoosh}`);
    } finally {
      Reflect.deleteProperty(rig.engine["openWorld"]["golf"]!, "frame");
    }
  });

  it("when a golfer's ball meets his head, then the smack is heard", () => {
    onMat();
    const ports = golf()["heads"]!["ports"];
    expect(heardWhile(() => ports.struck(rig.engine["ownCar"](), 0, 1, 2, 3, 1, 0, false)).map(({ kind }) => kind).join()).toBe(`${EFFECT.smack}`);
  });

  it("when he stands at the ball, then the club's head is down by the mat, it goes back as he winds up, and away from the ball he has it on his shoulder", () => {
    const mat = golf().tees[1]!;
    onMat();
    const address = clubHead();
    expect(Math.abs(address.y - mat), "metres over the mat").toBeLessThan(0.3);
    rig.engine["onFoot"].arms.press();
    rig.run(1);
    expect(clubHead().distanceTo(address), "metres back").toBeGreaterThan(0.8);
    standAt(golf().bag.x, golf().tees[1]!, golf().bag.z + 2, HELD.golfClub);
    expect(clubHead().y - mat, "on his shoulder").toBeGreaterThan(1.2);
  });

  it("when he holds fire at the ball, or has clicked once, then he reads how hard he would hit", () => {
    const { arms } = rig.engine["onFoot"];
    onMat();
    arms.press();
    rig.run(0.5);
    expect(hud().thing?.ball, "held").toMatch(/^hit at \d+ %$/);
    arms.release();
    onMat();
    rig.run(1.5);
    arms.press();
    rig.run(0.1);
    arms.release();
    rig.run(0.4);
    expect(hud().thing?.ball, "clicked").toMatch(/^hit at \d+ %$/);
  });

  it("when a finger is held on Fire at the ball, then he winds up; away from the mats it is the throw that a hold is", () => {
    const { arms, hands } = rig.engine["onFoot"];
    const press = (held: number): void => arms.pad({ ...blankPad(), connected: true }, { x: 0, y: 0, gas: 0, brake: 0, held, tapped: 0 });
    onMat();
    press(1 << PAD_BUTTON.rt);
    expect([arms["touchFor"] >= 0, hands.golf["woundFor"] >= 0], "at the ball: throws, winds up").toEqual([false, true]);
    press(0);
    standAt(golf().bag.x, golf().tees[1]!, golf().bag.z + 2, HELD.golfClub);
    press(1 << PAD_BUTTON.rt);
    expect([arms["touchFor"] >= 0, hands.golf["woundFor"] >= 0], "off the mats: throws, winds up").toEqual([true, false]);
    press(0);
  });

  it("when he stands at any mat's ball, or at the start or the cup of any hole, then he is on the range", () => {
    const { tees, mini } = golf();
    const roof = mini!["roof"];
    for (let tee = 0; tee < TEES.length; tee++) expect(golf().isOnRange(tees[3 * tee]!, tees[3 * tee + 1]!, tees[3 * tee + 2]!), `mat ${tee}`).toBe(true);
    for (const [hole, { tee, cup }] of HOLES.entries()) {
      for (const [name, spot] of Object.entries({ tee, cup })) {
        const at = roofPoint(roof, roof.halfDepth - spot.back, -spot.x);
        expect(golf().isOnRange(at.x, roof.top, at.z), `hole ${hole + 1}'s ${name}`).toBe(true);
      }
    }
  });

  it("when another player is on the mat he comes to, then he is told to wait and strikes no ball; when he was there first, he plays on", () => {
    const ports = rig.engine["openWorld"]["ports"];
    const { actorPlace } = ports;
    const other = { x: golf().tees[0]! - 0.6, y: golf().tees[1]! + 1.08, z: golf().tees[2]! };
    const comes = (): void => void (ports.actorPlace = (actor, out) => (actor === ports.ownActor() + 1 ? (Object.assign(out, other), true) : actorPlace(actor, out)));
    try {
      onMat();
      comes();
      rig.run(FRAME);
      expect(hud().thing?.use, "he was first").toBe("Tee off");
      standAt(golf().bag.x, golf().tees[1]!, golf().bag.z + 2, HELD.golfClub);
      onMat();
      expect(hud().thing?.note, "he is second").toEqual(["Driving range", "wait for a free mat"]);
      const blow = vi.spyOn(rig.walker(), "punch");
      expect(swing(0.6), "his ball").toBe(0);
      expect(blow, "a blow at who is there").not.toHaveBeenCalled();
      blow.mockRestore();
    } finally {
      ports.actorPlace = actorPlace;
    }
  });

  it("when a golfer's ball meets his head in the park, then he lies there, and is told by name who blames the wind", () => {
    standAt(5, 0, 12, HELD.none);
    const { tees } = golf();
    const heads = golf()["heads"]!;
    rig.engine["openWorld"]["grace"].pass(HEAD_GRACE_SECONDS);
    const aim = new Float64Array(3);
    expect(heads.find(0, 0, tees[0]!, tees[1]!, tees[2]!, NaN, aim), "control: a golfer sees him").toBe(true);
    heads.meet(Object.assign(new LookRay(), { eyeX: aim[0]!, eyeY: aim[1]!, eyeZ: aim[2]! - 0.5, dirX: 0, dirY: 0, dirZ: 1 }), 1, 7);
    rig.run(0.3);
    expect(rig.walker().state, "he is on his feet").not.toBe("stand");
    expect(rig.engine["onFoot"].hud()?.said?.line, "what he hears").toContain("the wind");
  });

  it("when he fires with the club away from the mats, then he strikes a blow with it as with a bat, and no ball flies", () => {
    const { bag } = golf();
    standAt(bag.x, golf().tees[1]!, bag.z + 2, HELD.golfClub);
    const blow = vi.spyOn(rig.walker(), "punch");
    expect(hud().thing?.use).toBe("Swing");
    expect(swing(FRAME)).toBe(0);
    expect(blow).toHaveBeenCalledTimes(1);
    blow.mockRestore();
  });

  it("when he stands at the start of a hole of the mini golf, then he putts there, and the next stroke is counted from where the ball lies", () => {
    const { mini } = golf();
    const roof = mini!["roof"];
    const start = roofPoint(roof, roof.halfDepth - HOLES[0]!.tee.back, -HOLES[0]!.tee.x);
    standAt(start.x + 0.5, roof.top, start.z, HELD.golfClub);
    expect(hud().thing).toMatchObject({ use: "Putt", ball: "putt, hole 1, stroke 1" });
    expect(swing(0.3), "no ball flies").toBe(0);
    expect(clubHead().y - roof.top, "the club is down till the stroke is over, though the ball has left him").toBeLessThan(1);
    rig.run(4);
    const ball = new Float64Array(3);
    expect(mini!.drawnAt(ball, 0), "it lies on the felt").toBe(true);
    expect(hypot3(ball[0]! - start.x, 0, ball[2]! - start.z), "metres from the start").toBeGreaterThan(0.2);
    expect(mini!.words(0)).toBe("putt, hole 1, stroke 2");
  });

  it("when he drives balls over the park with nobody in it, then nobody is hit and the town has nothing to tell", () => {
    const world = rig.engine["openWorld"];
    const crowd = world["crowd"]!;
    world.setHour(3);
    const told = vi.spyOn(crowd, "raiseNews");
    onMat();
    golf().state.fill(0);
    const { arms } = rig.engine["onFoot"];
    for (const seconds of [0.5, 0.8, 1.05]) {
      arms.press();
      rig.run(seconds);
      arms.release();
      rig.run(1.6);
    }
    rig.run(6);
    const far = [...golf().state.keys()].filter((ball) => golf().state[ball] !== 0 && ownerPlayer(golf()["golfer"][ball]!) >= 0).map((ball) => hypot3(golf().x[ball]! - golf().tees[0]!, 0, golf().z[ball]! - golf().tees[2]!));
    expect(far.length, "control: his balls").toBe(3);
    for (const metres of far) expect(metres, "control: over the park").toBeGreaterThan(20);
    expect(told.mock.calls.filter(([news]) => news === NEWS.golfHit), "people hit").toHaveLength(0);
    told.mockRestore();
    world.setHour(12);
  });

  it("when he goes off the roof with the club, then whoever runs the range calls after him once", () => {
    const keeper = vi.spyOn(rig.engine["openWorld"], "rangeKeeper").mockReturnValue(0);
    onMat();
    expect(hud().said, "control: up there nobody minds").toBeNull();
    standAt(golf().tees[0]!, 0, golf().tees[2]! + 8, HELD.golfClub);
    expect(hud().said?.line).toContain("club stays up here");
    rig.run(4);
    expect(hud().said, "he says it once").toBeNull();
    keeper.mockRestore();
  });
});
