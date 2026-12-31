import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Act, ACT, HAND, HAND_THINGS } from "../net/act-codec.ts";
import { HeldArt } from "../present/held-art.ts";
import { HELD, heldItem } from "../world/openworld/held-items.ts";
import { RemoteHands } from "./engine-remote-hands.ts";
import { DRIVE_FASTEST } from "./openworld-golf.ts";
import { OpenWorldPlayers } from "./openworld-players.ts";

const GUEST = 1;
const TORSO = { x: 10, y: 1, z: 20 };
const HAND_AT = new THREE.Vector3(10.2, 1.1, 20.4);
const FACING = { x: 0, y: 0, z: 1 };
/** The ball's place on the mat he stands at. */
const TEE = new THREE.Vector3(10.5, 0.1, 20.5);

/** A host who sees a guest on foot at `TORSO` with a can in his hand: what left that hand and came into it, and what his arms hold. */
function watching(isSeen = true, isGuest = false) {
  const players = new OpenWorldPlayers(10);
  const arms = { holds: -1 };
  const clock = { now: 100 };
  const lying = { is: true };
  const done: { what: string; id: number; from: THREE.Vector3; at: THREE.Vector3 }[] = [];
  const hands = new RemoteHands({
    pose: (_car, _id, out) => out.makeTranslation(HAND_AT) === out,
    hold: (_car, id) => void (arms.holds = id),
    thrown: (_car, id, from, v) => void done.push({ what: "thrown", id, from: from.clone(), at: v.clone() }),
    stood: (_car, id, from, to) => void done.push({ what: "stood", id, from: from.clone(), at: to.clone() }),
    taken: (at) => lying.is && done.push({ what: "taken", id: HELD.none, from: at.clone(), at: at.clone() }) > 0,
    golfed: (_car, from, v) => void done.push({ what: "golfed", id: HELD.golfClub, from: from.clone(), at: v.clone() }),
    golfTee: (_torso, out) => out.copy(TEE) === out,
    guest: () => isGuest,
    sendAct: () => {},
    now: () => clock.now,
  });
  const art = new HeldArt();
  const frame = (): void => hands.frame(players, art);
  /** The host has his record: he holds `id`. */
  const seenHolding = (id: number): void => {
    players.armsSeen[GUEST] = 1;
    players.armsWeapon[GUEST] = id;
    Object.assign(players.armsPlace[GUEST]!, TORSO);
    frame();
  };
  if (isSeen) seenHolding(HELD.can);
  /** The guest's machine says what his hand did. */
  const says = (how: number, id: number, at: { x: number; y: number; z: number } = HAND_AT, dir: { x: number; y: number; z: number } = FACING): boolean => {
    const act = new Act();
    Object.assign(act, { kind: ACT.hand, arg: how * HAND_THINGS + id, eyeX: at.x, eyeY: at.y, eyeZ: at.z, dirX: dir.x, dirY: dir.y, dirZ: dir.z });
    return hands.hear(GUEST, act);
  };
  return { done, arms, clock, lying, frame, seenHolding, says, hands, players };
}

describe("given somebody on foot at the driving range with a golf club in his hand", () => {
  it("when he is a guest and says he struck a ball, then it flies at the host as he struck it, the club stays in his hand, and a flood of them is refused", () => {
    const r = watching(false);
    r.seenHolding(HELD.golfClub);
    r.says(HAND.drives, HELD.golfClub, TEE, { x: 0, y: 0.6, z: 0.7 });
    r.frame();
    expect(r.done.map(({ what }) => what).join()).toBe("golfed");
    expect(r.done[0]!.from.distanceTo(TEE), "from the mat (m)").toBeLessThan(1e-6);
    expect(r.done[0]!.at.length(), "its speed (m/s)").toBeCloseTo(DRIVE_FASTEST * Math.hypot(0.6, 0.7), 6);
    expect(r.arms.holds, "in his hand").toBe(HELD.golfClub);
    for (let more = 0; more < 20; more++) r.says(HAND.drives, HELD.golfClub, TEE);
    expect(r.done.length, "balls in one moment").toBeLessThanOrEqual(2);
  });

  it("when another guest watches him, then a ball flies there for each step of his counter, to where his record says", () => {
    const r = watching(false, true);
    r.seenHolding(HELD.golfClub);
    r.frame();
    r.done.length = 0;
    r.frame();
    expect(r.done, "control: he has struck none").toHaveLength(0);
    r.players.armsShots[GUEST] = 1;
    r.players.armsFar.set([TEE.x, TEE.y + 12, TEE.z + 30], 3 * GUEST);
    r.frame();
    r.frame();
    expect(r.done.map(({ what }) => what).join()).toBe("golfed");
    expect(r.done[0]!.at.distanceTo(new THREE.Vector3(0, 12, 30)), "its way (m/s)").toBeLessThan(1e-3);
  });
});

describe("given a host who sees a guest on foot with a can in his hand", () => {
  // mutation: sed -i 's/if (this.was\[car\] !== id \&\& this.host.guest()) this.change/if (this.was[car] !== id) this.change/' src/game/engine/engine-remote-hands.ts
  it("when the guest says he threw it and his record then shows an empty hand, then it flies once, from his hand, no faster than a can is thrown", () => {
    const r = watching();
    expect(r.says(HAND.throws, HELD.can), "the act was one of a hand").toBe(true);
    r.frame();
    r.seenHolding(HELD.none);
    expect(r.done.map(({ what }) => what).join(), "what the host saw").toBe("thrown");
    expect(r.done[0]!.id, "the thing").toBe(HELD.can);
    expect(r.done[0]!.from.distanceTo(HAND_AT), "from his hand (m)").toBeLessThan(1e-6);
    const speed = r.done[0]!.at.length();
    expect(speed, "its speed (m/s)").toBeGreaterThan(heldItem(HELD.can).throwSpeed);
    expect(speed, "its speed (m/s)").toBeLessThan(15);
  });

  // mutation: sed -i 's/ : HELD.none;$/ : players.armsWeapon[car]!;/' src/game/engine/engine-remote-hands.ts
  it("when the guest has let go of it and his record still shows it, then it is in his hand no more; when he takes another, it is", () => {
    const r = watching();
    expect(r.arms.holds, "control: in his hand").toBe(HELD.can);
    r.says(HAND.throws, HELD.can, HAND_AT, { x: 0, y: 0, z: 0 });
    r.frame();
    expect(r.arms.holds, "in his hand once he let it fall").toBe(HELD.none);
    expect(r.done[0]!.at.length(), "how fast it falls from it (m/s)").toBe(0);
    r.says(HAND.takes, HELD.can);
    r.frame();
    expect(r.arms.holds, "in his hand once he took another").toBe(HELD.can);
  });

  // mutation: sed -i 's/? this.palm\[car\]! : _spot, _spot);/? _spot : _spot, _spot);/' src/game/engine/engine-remote-hands.ts
  it("when he stands it on a table, then it goes down from his hand to that spot", () => {
    const r = watching();
    const table = { x: 10.2, y: 0.9, z: 20.9 };
    r.says(HAND.stands, HELD.can, table);
    expect(r.done.map(({ what }) => what).join(), "what the host saw").toBe("stood");
    expect(r.done[0]!.from.distanceTo(HAND_AT), "from his hand (m)").toBeLessThan(1e-6);
    expect(r.done[0]!.at.distanceTo(table), "to the spot (m)").toBeLessThan(1e-6);
  });

  // mutation: sed -i 's/this.host.now() > this.takeUntil\[car\]! || //' src/game/engine/engine-remote-hands.ts
  it("when he takes what does not lie there yet, then it is taken once it does; what never does is waited for four seconds", () => {
    const r = watching();
    r.lying.is = false;
    r.says(HAND.takes, HELD.can);
    r.frame();
    expect(r.done, "taken before it lies there").toHaveLength(0);
    r.lying.is = true;
    r.frame();
    r.frame();
    expect(r.done.map(({ what }) => what).join(), "once it lies there").toBe("taken");
    r.lying.is = false;
    r.says(HAND.takes, HELD.can);
    r.clock.now += 5;
    r.frame();
    r.lying.is = true;
    r.frame();
    expect(r.done, "what came to lie there five seconds later stays").toHaveLength(1);
  });

  const refused = [
    // mutation: sed -i 's/ || !isThing(id) || / || /' src/game/engine/engine-remote-hands.ts
    { it: "when he says he threw a shotgun, then nothing flies", id: HELD.shotgun, aside: 0 },
    // mutation: sed -i 's/ \&\& heldItem(id).hands === 1;/;/' src/game/engine/engine-remote-hands.ts
    { it: "when he says he threw a bin with one hand, then nothing flies", id: HELD.litterBin, aside: 0 },
    // mutation: sed -i 's/^    if (id >= HELD_COUNT || /    if (/' src/game/engine/engine-remote-hands.ts
    { it: "when he names a thing there is none of, then nothing flies", id: HAND_THINGS - 1, aside: 0 },
    // mutation: sed -i 's/^const HAND_REACH = 12;/const HAND_REACH = 120;/' src/game/engine/engine-remote-hands.ts
    { it: "when he says it left a hand 13 m from where he was last seen, then nothing flies", id: HELD.can, aside: 13 },
  ];
  for (const { it: what, id, aside } of refused) {
    it(what, () => {
      const r = watching();
      r.says(HAND.throws, id, { ...HAND_AT, x: TORSO.x + aside });
      expect(r.done, "what flew").toHaveLength(0);
      r.says(HAND.throws, HELD.can);
      expect(r.done, "control: a can from his hand flies").toHaveLength(1);
    });
  }

  // mutation: sed -i 's/^      this.place\[car\]!.copy(place);//' src/game/engine/engine-remote-hands.ts
  it("when he is in his car by the time his throw is heard, then it flies; from one the host has never seen on foot, nothing does", () => {
    for (const isSeen of [true, false]) {
      const r = watching(isSeen);
      r.hands.frame(null, new HeldArt());
      r.says(HAND.throws, HELD.can);
      expect(r.done, `seen before: ${isSeen}`).toHaveLength(isSeen ? 1 : 0);
    }
  });

  // mutation: sed -i 's/^const HAND_EVERY_S = 0.1;/const HAND_EVERY_S = 0;/' src/game/engine/engine-remote-hands.ts
  it("when a hundred throws come at once, then no more fly than hands do in a second, and a moment later he can throw again", () => {
    const r = watching();
    for (let at = 0; at < 100; at++) r.says(HAND.throws, HELD.can);
    expect(r.done.length, "flying of a hundred").toBe(11);
    r.clock.now += 0.2;
    r.says(HAND.throws, HELD.can);
    expect(r.done.length, "a moment later").toBe(12);
  });
});
