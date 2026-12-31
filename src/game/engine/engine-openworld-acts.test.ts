import { describe, expect, it } from "vitest";
import { LookRay } from "../ai/civilians/civilian-look.ts";
import { firstMismatch } from "../kernel/compare-arrays.test-util.ts";
import { hypot3 } from "../kernel/physics-core.js";
import { ACT, Act, NAMED } from "../net/act-codec.ts";
import { SEATS_NOTICE } from "../net/seats-codec.ts";
import { type Blow, blowOf, FIST, HELD } from "../world/openworld/held-items.ts";
import { WEAPONS } from "./engine-onfoot-arms.ts";
import { OpenWorldActs, PlayerBlows } from "./engine-openworld-acts.ts";
import type { ActorPlace } from "./engine-openworld-law.ts";

const HOST = 0;
const GUEST = 1;
const VICTIM = 2;
const PISTOL_SLOT = 1;
const SHOTGUN_SLOT = 2;
const RIFLE_SLOT = 3;
/** The guest's torso, level and facing +z. */
const GUEST_AT: ActorPlace = { x: 10, y: 1, z: 20, heading: 0, velocityX: 0, velocityZ: 0 };
const SHOT_FROM_EYE = { x: 10, y: 2.3, z: 20 };

type Punch = { actor: number; x: number; z: number; dirX: number; dirZ: number; blow: Blow; rise: number };
type Shot = { actor: number; ray: LookRay };
type Sent = { kind: number; arg: number; eyeX: number; eyeY: number; eyeZ: number; dirX: number; dirY: number; dirZ: number };
type Looked = { ray: LookRay; range: number };
type HookFire = { actor: number; eyeZ: number; sawPerson: boolean };

/** The host's acts over a stub director: who stands where, the clock, the gun's hand and the walls, and what the director was asked to resolve and the guest sent. */
function rig(guest = false) {
  const places = new Map<number, ActorPlace>([[GUEST, GUEST_AT]]);
  const clock = { now: 100 };
  /** What the guest's record has in his hand. */
  const hand = { held: HELD.none };
  const punches: Punch[] = [];
  const shots: Shot[] = [];
  const sent: Sent[] = [];
  const fired = { count: 0 };
  /** The car each seated actor sits in, and the get-ins and get-outs the seats were asked to carry out. */
  const seated = new Map<number, number>();
  const getIns: { actor: number; car: number }[] = [];
  const getOuts: number[] = [];
  const looks: Looked[] = [];
  /** What the host's hook was asked for: fires, cuts (the actor) and winch changes. */
  const hooks = { fires: [] as HookFire[], cuts: [] as number[], reels: [] as { actor: number; on: boolean }[], breaks: [] as number[] };
  const met = { along: null as number | null };
  const turned: { dx: number; dz: number }[] = [];
  /** The hand the gun is in (null: no gun shown) and how far (m) its tip is from the hand along the barrel; and the z of each wall that stands across the street (a wall is between two points when they lie either side of it). */
  const gun = { hand: null as { x: number; y: number; z: number } | null, tip: 0.4 };
  const wallsAtZ: number[] = [];
  const acts = new OpenWorldActs(
    {
      actorPlace: (actor, out) => {
        const place = places.get(actor);
        if (place) Object.assign(out, place);
        return place !== undefined;
      },
      holds: () => hand.held,
      now: () => clock.now,
      self: () => (guest ? GUEST : HOST),
      guest: () => guest,
      face: (dx, dz) => void turned.push({ dx, dz }),
      layGun: (x, y, z, out) => {
        if (gun.hand === null) return false;
        const length = hypot3(x - gun.hand.x, y - gun.hand.y, z - gun.hand.z);
        out.x = gun.hand.x + ((x - gun.hand.x) / length) * gun.tip;
        out.y = gun.hand.y + ((y - gun.hand.y) / length) * gun.tip;
        out.z = gun.hand.z + ((z - gun.hand.z) / length) * gun.tip;
        return true;
      },
      sendAct: (kind, arg, eye, dir) => void sent.push({ kind, arg, eyeX: eye.x, eyeY: eye.y, eyeZ: eye.z, dirX: dir.x, dirY: dir.y, dirZ: dir.z }),
      hookFire: (actor, ray, sawPerson) => void hooks.fires.push({ actor, eyeZ: ray.eyeZ, sawPerson }),
      hookCut: (actor) => void hooks.cuts.push(actor),
      hookReel: (actor, on) => void hooks.reels.push({ actor, on }),
      breakOut: (actor) => void hooks.breaks.push(actor),
      seatedCar: (actor) => seated.get(actor) ?? -1,
      getIn: (actor, car) => {
        getIns.push({ actor, car });
        return 0;
      },
      getOut: (actor) => {
        getOuts.push(actor);
        return 0;
      },
    },
    {
      punch: (actor, x, _feet, z, dirX, dirZ, blow, rise) => punches.push({ actor, x, z, dirX, dirZ, blow, rise }) > 0,
      feelBlow: () => false,
      shoot: (actor, ray) => {
        shots.push({ actor, ray: Object.assign(new LookRay(), ray) });
        return 7;
      },
      // A guest looks twice: along his aim ray, to find and name the target, and then (with no name asked) along the tip's line to it, for his own tracer. That second look meets nothing before the target here.
      meet: (_actor, ray, range, named) => {
        if (guest && (named === null || named === undefined)) return range;
        looks.push({ ray: Object.assign(new LookRay(), ray), range });
        return met.along ?? range;
      },
      wallBetween: (_ax, _ay, az, _bx, _by, bz) => wallsAtZ.some((wall) => (az - wall) * (bz - wall) < 0),
      placeNamed: () => false,
      shotFired: () => void fired.count++,
    },
  );
  return { acts, places, clock, hand, punches, shots, sent, fired, looks, met, turned, gun, wallsAtZ, seated, getIns, getOuts, hooks };
}

/** A hook act of `kind` whose eye is at (x, 1, z), looking along +z; `person` 1: his reticle was on a person (the act names a civilian). */
function hookAct(kind: number, x: number, z: number, person = 0): Act {
  const act = new Act();
  act.kind = kind;
  act.named.kind = person === 1 ? NAMED.civilian : NAMED.nothing;
  act.eyeX = x;
  act.eyeY = GUEST_AT.y;
  act.eyeZ = z;
  act.dirZ = 1;
  return act;
}

describe("given a host that hears a guest's hook acts while the guest stands on foot at (10, 1, 20)", () => {
  const fireCases = [
    { it: "when he fires along a sight line from 12 m behind him that passes his torso, his reticle on a person, then the host fires his hook along that line and knows he saw a person", x: 10, z: 8, arg: 1, fires: 1, sawPerson: true },
    { it: "when his reticle was on no person, then the host fires his hook and knows he saw none", x: 10, z: 8, arg: 0, fires: 1, sawPerson: false },
    { it: "when the sight line passes 5 m from his torso, then no hook is fired", x: 15, z: 8, arg: 1, fires: 0, sawPerson: false },
    { it: "when the eye is 50 m from his torso, farther than any camera boom, then no hook is fired", x: 10, z: -30, arg: 1, fires: 0, sawPerson: false },
    { it: "when the eye is 2 m ahead of the host's view of his torso (he sprints; the host sees him late), then the host fires his hook", x: 10, z: 22, arg: 1, fires: 1, sawPerson: true },
    { it: "when the eye is 20 m ahead of him along the line, where no camera of his is, then no hook is fired", x: 10, z: 40, arg: 1, fires: 0, sawPerson: false },
  ] as const;
  for (const testCase of fireCases) {
    it(testCase.it, () => {
      const r = rig();
      r.acts.hear(GUEST, hookAct(ACT.hookFire, testCase.x, testCase.z, testCase.arg));
      expect(r.hooks.fires.length, "the hook's fires on the host").toBe(testCase.fires);
      if (testCase.fires === 0) return;
      const fire = r.hooks.fires[0]!;
      expect(fire.actor, "the actor whose hook fired").toBe(GUEST);
      expect(fire.eyeZ, "the line's eye (z)").toBe(testCase.z);
      expect(fire.sawPerson, "the host knows his reticle was on a person").toBe(testCase.sawPerson);
    });
  }

  const wallCases = [
    { it: "when the eye is 2 m ahead of him and a wall stands between it and his torso (he is pressed to a facade), then no hook is fired", eyeZ: 22, wallZ: 21, fires: 0 },
    { it: "when the eye is 12 m behind him and a wall's footprint lies between (a camera over a roof), then the host still fires his hook", eyeZ: 8, wallZ: 15, fires: 1 },
  ] as const;
  for (const testCase of wallCases) {
    it(testCase.it, () => {
      const r = rig();
      r.wallsAtZ.push(testCase.wallZ);
      r.acts.hear(GUEST, hookAct(ACT.hookFire, 10, testCase.eyeZ, 1));
      expect(r.hooks.fires.length, "the hook's fires on the host").toBe(testCase.fires);
    });
  }

  it("when he cuts, reels and stops reeling, then the host cuts his cables and turns his winch on and off", () => {
    const r = rig();
    for (const kind of [ACT.hookCut, ACT.hookReelOn, ACT.hookReelOff]) r.acts.hear(GUEST, hookAct(kind, 10, 20));
    expect(firstMismatch(r.hooks.cuts, [GUEST]), "actors whose cables were cut").toBeUndefined();
    expect(r.hooks.reels.map((reel) => `${reel.actor}:${reel.on}`).join(" "), "winch changes, actor:on").toBe("1:true 1:false");
  });
});

describe("given a host that hears a guest's shotgun shot whose line runs east from an eye east of his torso", () => {
  const originCases = [
    { it: "when the shot starts 3.6 m from the host's view of his torso (a long gun's tip, 1.4 m out, and a sprint's lag), then it is carried out", away: 3.357, expected: true },
    { it: "when the shot starts 4.3 m from the host's view of his torso, then nothing is fired", away: 4.099, expected: false },
  ] as const;
  for (const testCase of originCases) {
    it(testCase.it, () => {
      const r = rig();
      r.acts.hear(GUEST, actAt(ACT.shot, SHOTGUN_SLOT, testCase.away, { x: 1, y: 0, z: 0 }));
      expect(r.shots.length > 0, "rays fired").toBe(testCase.expected);
    });
  }
});

/** An act of `kind` whose eye is `away` m east of the guest's torso (and 1.3 m up for a shot), along `dir`. */
function actAt(kind: number, arg: number, away: number, dir = { x: 0, y: 0, z: 1 }): Act {
  const act = new Act();
  act.kind = kind;
  act.arg = arg;
  act.eyeX = SHOT_FROM_EYE.x + away;
  act.eyeY = SHOT_FROM_EYE.y;
  act.eyeZ = SHOT_FROM_EYE.z;
  act.dirX = dir.x;
  act.dirY = dir.y;
  act.dirZ = dir.z;
  return act;
}

describe("given a host that hears a guest's acts while the guest stands on foot at (10, 1, 20)", () => {
  const eyeCases = [
    { it: "when the guest's punch names an eye 2 m from his torso, then the host throws it as car 1's from his torso along the act's direction", away: 2, expected: 1 },
    { it: "when the guest's punch names an eye 10 m from his torso, then nothing is thrown", away: 10, expected: 0 },
  ] as const;
  for (const testCase of eyeCases) {
    it(testCase.it, () => {
      const r = rig();
      r.acts.hear(GUEST, actAt(ACT.punch, 0, testCase.away));
      expect(r.punches.length, "punches thrown").toBe(testCase.expected);
      if (testCase.expected === 0) return;
      const first = r.punches[0]!;
      expect(first.actor, "the actor").toBe(GUEST);
      expect([first.x, first.z, first.dirX, first.dirZ], "from his torso along the act's direction").toEqual([10, 20, 0, 1]);
    });
  }

  it("when the guest strikes down at a hood, then the host strikes as steeply; straight down is no blow", () => {
    const r = rig();
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0, { x: 0, y: -0.6, z: 0.8 }));
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0, { x: 0, y: -1, z: 0 }));
    expect(r.punches.length, "blows").toBe(1);
    expect(r.punches[0]!.rise, "m up a level metre").toBeCloseTo(-0.75, 5);
    expect([r.punches[0]!.dirX, r.punches[0]!.dirZ], "its level way").toEqual([0, 1]);
  });

  const rayCases = [
    { it: "when the guest's shot comes from an eye 30 m behind him along his aim, then it is carried out, from the point on that line nearest his torso", behind: 30, aside: 0, expected: 1 },
    { it: "when the same ray is moved 10 m sideways, then nothing is fired", behind: 30, aside: 10, expected: 0 },
    { it: "when the guest's shot passes 0.5 m from his torso, then it is carried out", behind: 0, aside: 0.5, expected: 1 },
  ] as const;
  for (const testCase of rayCases) {
    it(testCase.it, () => {
      const r = rig();
      const act = actAt(ACT.shot, PISTOL_SLOT, testCase.aside);
      act.eyeZ -= testCase.behind;
      r.acts.hear(GUEST, act);
      expect(r.shots.length, "rays fired").toBe(testCase.expected);
      expect(r.fired.count, "shots the law heard").toBe(testCase.expected);
      if (testCase.expected === 0) return;
      const ray = r.shots[0]!.ray;
      expect(ray.eyeZ, "the ray starts level with his torso, not at the far eye").toBeCloseTo(GUEST_AT.z, 6);
      expect(ray.eyeX, "and on the aim line").toBeCloseTo(act.eyeX, 6);
    });
  }

  it("when the shot comes from a far eye, then the distance the host reports runs from that eye, so the guest's tracer ends where the ray did", () => {
    const r = rig();
    r.places.set(HOST, GUEST_AT);
    const aim = Object.assign(new LookRay(), { eyeX: 10, eyeY: 1.3, eyeZ: -10, dirZ: 1 });
    expect(r.acts.shootBy(HOST, aim, WEAPONS.pistol), "metres from the eye to where the ray ended").toBeCloseTo(30 + 7, 6);
  });

  it("when the guest is not on foot, then his punch and his shot do nothing; on foot again they do", () => {
    const r = rig();
    r.places.delete(GUEST);
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
    r.acts.hear(GUEST, actAt(ACT.shot, PISTOL_SLOT, 0));
    expect([r.punches.length, r.shots.length, r.fired.count], "carried out while he is in his car").toEqual([0, 0, 0]);
    r.places.set(GUEST, GUEST_AT);
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
    r.clock.now += 1;
    r.acts.hear(GUEST, actAt(ACT.shot, PISTOL_SLOT, 0));
    expect([r.punches.length, r.shots.length, r.fired.count], "carried out once he stands").toEqual([1, 1, 1]);
  });

  const cooldownCases = [
    { it: "when two punches come 0.05 s apart, then one is thrown", gap: 0.05, expected: 1 },
    { it: "when two punches come 0.6 s apart, then both are thrown", gap: 0.6, expected: 2 },
  ] as const;
  for (const testCase of cooldownCases) {
    it(testCase.it, () => {
      const r = rig();
      r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
      r.clock.now += testCase.gap;
      r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
      expect(r.punches.length, "punches thrown").toBe(testCase.expected);
    });
  }

  const lateCases = [
    // mutation: sed -i 's/PLAYER_PUNCH_COOLDOWN, ACT_BACKLOG_S, ACT_EYE_REACH/PLAYER_PUNCH_COOLDOWN, 0, ACT_EYE_REACH/' src/game/engine/engine-openworld-acts.ts
    { it: "when three punches made 0.6 s apart come, the first 0.25 s late, then all three are thrown", kind: ACT.punch, comeAt: [0.25, 0.6, 1.2], expected: 3 },
    // mutation: sed -i 's/HOOK_FIRE_COOLDOWN, ACT_BACKLOG_S, HOOK_EYE_REACH/HOOK_FIRE_COOLDOWN, 0, HOOK_EYE_REACH/' src/game/engine/engine-openworld-acts.ts
    { it: "when two hook fires held up by one lost message come together, then both are carried out", kind: ACT.hookFire, comeAt: [0.4, 0.4], expected: 2 },
  ] as const;
  for (const testCase of lateCases) {
    it(testCase.it, () => {
      const r = rig();
      const start = r.clock.now;
      for (const at of testCase.comeAt) {
        r.clock.now = start + at;
        r.acts.hear(GUEST, actAt(testCase.kind, 0, 0));
      }
      expect(r.punches.length + r.hooks.fires.length, "carried out").toBe(testCase.expected);
    });
  }

  // mutation: sed -i 's/^    this.busyUntil\[slot\] = start + /    this.busyUntil[slot] = now + /' src/game/engine/engine-openworld-acts.ts
  it("when the guest's record has a baseball bat in his hand, then the host strikes with the bat, no oftener than it can be swung; with a cup in it he strikes with his fist", () => {
    const r = rig();
    r.hand.held = HELD.bat;
    for (let at = 0; at < 20; at++) {
      r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
      r.clock.now += 0.3;
    }
    expect(r.punches.every(({ blow }) => blow === blowOf(HELD.bat)), "every blow the bat's").toBe(true);
    expect(r.punches.length, "blows of twenty in 6 s, one every 0.95 s and the allowance").toBeLessThanOrEqual(8);
    r.clock.now += 1;
    r.hand.held = HELD.cup;
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
    expect(r.punches.at(-1)!.blow, "with a cup in his hand").toBe(FIST);
  });

  it("when punches keep coming twice as fast as he can throw them for six seconds, then no more are thrown than in that time and the allowance", () => {
    const r = rig();
    for (let at = 0; at < 20; at++) {
      r.acts.hear(GUEST, actAt(ACT.punch, 0, 0));
      r.clock.now += 0.3;
    }
    expect(r.punches.length, "punches thrown of twenty").toBeGreaterThanOrEqual(10);
    expect(r.punches.length, "punches thrown of twenty").toBeLessThanOrEqual(11);
  });

  const gunGapCases = [
    { it: "when two shotgun shots come 0.1 s apart, then one is fired", slot: SHOTGUN_SLOT, gap: 0.1, expected: 1 },
    { it: "when two shotgun shots come 0.9 s apart, then both are fired", slot: SHOTGUN_SLOT, gap: 0.9, expected: 2 },
  ] as const;
  for (const testCase of gunGapCases) {
    it(testCase.it, () => {
      const r = rig();
      r.acts.hear(GUEST, actAt(ACT.shot, testCase.slot, 0));
      r.clock.now += testCase.gap;
      r.acts.hear(GUEST, actAt(ACT.shot, testCase.slot, 0));
      expect(r.fired.count, "shots fired").toBe(testCase.expected);
    });
  }

  it("when five rifle acts are delivered in one instant after a 0.5 s gap, then all five are carried out; twenty in one instant are cut to the 0.5 s allowance", () => {
    const bunch = (acts: number): number => {
      const r = rig();
      r.clock.now += 0.5;
      for (let at = 0; at < acts; at++) r.acts.hear(GUEST, actAt(ACT.shot, RIFLE_SLOT, 0));
      return r.fired.count;
    };
    expect(bunch(5), "rifle shots carried out of five").toBe(5);
    expect(bunch(20), "rifle shots carried out of twenty").toBe(5);
  });

  it("when rifle acts keep coming twice as fast as the gun fires for two seconds, then they are cut to the gun's count plus the 0.5 s backlog, and at the gun's own rate all are carried out", () => {
    const stream = (every: number): number => {
      const r = rig();
      for (let at = 0; at * every < 2; at++) {
        r.acts.hear(GUEST, actAt(ACT.shot, RIFLE_SLOT, 0));
        r.clock.now += every;
      }
      return r.fired.count;
    };
    const fast = stream(0.05);
    expect(fast, "shots carried out of forty sent").toBeGreaterThan(15);
    expect(fast, "no more than two seconds of the gun's fire and a half second's backlog").toBeLessThanOrEqual(Math.ceil((2 + 0.5) / WEAPONS.rifle.every));
    expect(stream(0.12), "shots carried out at the gun's own rate").toBe(17);
  });

  it("when rifle acts arrive at the gun's own rate with 0.05 s of jitter either way, then every one is carried out", () => {
    const r = rig();
    let sent = 0;
    for (let at = 0; at * WEAPONS.rifle.every < 2; at++) {
      r.acts.hear(GUEST, actAt(ACT.shot, RIFLE_SLOT, 0));
      sent++;
      r.clock.now += WEAPONS.rifle.every + (at % 2 === 0 ? -0.05 : 0.05);
    }
    expect(r.fired.count, `shots carried out of ${sent} sent`).toBe(sent);
  });

  it("when the act is another family's, or its weapon is not a gun, then the host does nothing; a pistol shot beside them is fired", () => {
    const r = rig();
    for (const kind of [ACT.hookFire, ACT.hookCut, ACT.hookReelOn, ACT.hookReelOff, ACT.getIn, ACT.getOut]) r.acts.hear(GUEST, actAt(kind, 0, 0));
    for (const arg of [0, 4, 9]) r.acts.hear(GUEST, actAt(ACT.shot, arg, 0));
    expect([r.punches.length, r.shots.length], "carried out").toEqual([0, 0]);
    r.acts.hear(GUEST, actAt(ACT.shot, PISTOL_SLOT, 0));
    expect(r.shots.length, "the pistol shot").toBe(1);
  });

  it("when a guest who sits nowhere asks to get out, then nobody is got out and he is told of no refusal; one who has a seat is got out of it", () => {
    const r = rig();
    expect(r.acts.hear(GUEST, actAt(ACT.getOut, 0, 0)), "the notice to one with no seat").toBe(SEATS_NOTICE.none);
    expect(r.getOuts, "got out").toHaveLength(0);
    expect(r.hooks.breaks.join(), "who is let out of a crashed police car, if he sits in one").toBe(String(GUEST));
    r.seated.set(GUEST, 0);
    expect(r.acts.hear(GUEST, actAt(ACT.getOut, 0, 0)), "the notice to one with a seat").toBe(SEATS_NOTICE.none);
    expect(r.getOuts, "got out of his seat").toHaveLength(1);
  });

  it("when the direction is not a unit vector, then nothing is carried out", () => {
    const r = rig();
    r.acts.hear(GUEST, actAt(ACT.punch, 0, 0, { x: 0, y: 0, z: 0 }));
    r.acts.hear(GUEST, actAt(ACT.shot, PISTOL_SLOT, 0, { x: 0, y: 0, z: 3 }));
    expect([r.punches.length, r.shots.length], "carried out").toEqual([0, 0]);
  });
});

/** The angle (rad) between two unit rays. */
function angleBetween(a: LookRay, b: LookRay): number {
  return Math.acos(Math.min(1, a.dirX * b.dirX + a.dirY * b.dirY + a.dirZ * b.dirZ));
}

describe("given a guest's shotgun shot heard by the host", () => {
  const aim = actAt(ACT.shot, SHOTGUN_SLOT, 0, { x: 0, y: 0, z: 1 });
  const sight = Object.assign(new LookRay(), { eyeX: aim.eyeX, eyeY: aim.eyeY, eyeZ: aim.eyeZ, dirX: 0, dirY: 0, dirZ: 1 });

  it("when it is carried out, then eight rays leave the eye, each inside the gun's cone of the sight line and not all the same, and the law hears one shot", () => {
    const r = rig();
    r.acts.hear(GUEST, aim);
    expect(r.shots.length, "rays").toBe(WEAPONS.shotgun.rays);
    expect(r.fired.count, "shots the law heard").toBe(1);
    for (const shot of r.shots) {
      expect(angleBetween(shot.ray, sight), "ray off the sight line (rad)").toBeLessThanOrEqual(WEAPONS.shotgun.cone + 1e-9);
      expect(hypot3(shot.ray.eyeX - aim.eyeX, shot.ray.eyeY - aim.eyeY, shot.ray.eyeZ - aim.eyeZ), "ray from the eye (m)").toBeLessThan(1e-9);
    }
    expect(new Set(r.shots.map((shot) => shot.ray.dirX)).size, "distinct rays").toBeGreaterThan(1);
  });

  it("when the same act is heard again after its cooldown, then its rays fall elsewhere; a fresh host given the same acts draws the same rays", () => {
    const first = rig();
    first.acts.hear(GUEST, aim);
    first.clock.now += 1;
    first.acts.hear(GUEST, aim);
    const second = rig();
    second.acts.hear(GUEST, aim);
    const sameAsFirst = first.shots.slice(0, 8).every((shot, at) => shot.ray.dirX === second.shots[at]!.ray.dirX);
    const repeated = first.shots.slice(8).every((shot, at) => shot.ray.dirX === first.shots[at]!.ray.dirX);
    expect(sameAsFirst, "a fresh host's first shot").toBe(true);
    expect(repeated, "the replayed shot's rays equal the first's").toBe(false);
  });
});

describe("given this machine's own player", () => {
  it("when the host's player punches and fires, then it is the host's own punchBy and shootBy for car 0 that carry them out", () => {
    const r = rig();
    r.places.set(HOST, { x: 1, y: 1, z: 2, heading: 0, velocityX: 0, velocityZ: 0 });
    r.acts.punchLanded(0, 1);
    const far = r.acts.shootLocal(Object.assign(new LookRay(), { dirZ: 1 }), WEAPONS.pistol);
    expect(r.punches.length, "punches").toBe(1);
    expect(firstMismatch([r.punches[0]!.actor, r.punches[0]!.x, r.punches[0]!.z], [HOST, 1, 2]), "the punch's actor and place").toBeUndefined();
    expect(firstMismatch(r.shots.map((shot) => shot.actor), [HOST]), "the actors the rays were fired for").toBeUndefined();
    expect(far, "how far the farthest ray went from the muzzle, which with no gun shown is his torso: the shot now leaves it (m)").toBe(7);
    expect(r.sent.length, "nothing is sent by the host").toBe(0);
  });

  it("when a guest's player punches and fires, then both are sent to the host as acts and nothing is carried out on his machine", () => {
    const r = rig(true);
    r.acts.punchLanded(0, 1);
    const aim = Object.assign(new LookRay(), { eyeX: 10, eyeY: 1.3, dirZ: 1 });
    const far = r.acts.shootLocal(aim, WEAPONS.shotgun);
    expect(r.sent.length, "acts sent").toBe(2);
    expect(firstMismatch(r.sent.flatMap((act) => [act.kind, act.arg, act.eyeX, act.dirZ]), [ACT.punch, 0, 10, 1, ACT.shot, SHOTGUN_SLOT, 10, 1], 1e-3), "kind, arg, eye x and direction z of each act").toBeUndefined();
    expect(far, "the tracer's length (m)").toBeGreaterThan(10);
    expect([r.punches.length, r.shots.length], "carried out locally").toEqual([0, 0]);
  });
});

/** A cursor ray from a camera 20 m behind and 20 m aside of the torso at (10, 1, 20), toward a point 5 m off its side; it passes the torso far outside the shot's reach. */
function cursorRay(): LookRay {
  const aim = new LookRay();
  aim.eyeX = 30;
  aim.eyeY = 3;
  aim.eyeZ = 0;
  const length = hypot3(20 - 30, 1.3 - 3, 25 - 0);
  aim.dirX = -10 / length;
  aim.dirY = (1.3 - 3) / length;
  aim.dirZ = 25 / length;
  return aim;
}

/** Where a shot at the point `along` m down `aim` from its point nearest the torso leaves from and goes: that nearest point, the unit direction from the torso to the meeting point and its distance (m) from the torso. */
function towardMeeting(aim: LookRay, along: number): { nearest: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number }; length: number } {
  const behind = (GUEST_AT.x - aim.eyeX) * aim.dirX + (GUEST_AT.y - aim.eyeY) * aim.dirY + (GUEST_AT.z - aim.eyeZ) * aim.dirZ;
  const nearest = { x: aim.eyeX + aim.dirX * behind, y: aim.eyeY + aim.dirY * behind, z: aim.eyeZ + aim.dirZ * behind };
  const x = nearest.x + aim.dirX * along - GUEST_AT.x;
  const y = nearest.y + aim.dirY * along - GUEST_AT.y;
  const z = nearest.z + aim.dirZ * along - GUEST_AT.z;
  const length = hypot3(x, y, z);
  return { nearest, dir: { x: x / length, y: y / length, z: z / length }, length };
}

describe("given a player whose cursor ray passes 11 m from his torso, the camera pulled back", () => {
  const meeting = 12.5;

  it("when the host's own player fires and the ray meets something, then the shot leaves his torso toward that point, and the aim is rewritten to it", () => {
    const r = rig();
    r.places.set(HOST, GUEST_AT);
    r.met.along = meeting;
    const aim = cursorRay();
    const expected = towardMeeting(cursorRay(), meeting);
    r.acts.shootLocal(aim, WEAPONS.pistol);
    expect(r.looks.length, "looks along the cursor ray").toBe(1);
    expect(r.looks[0]!.range, "within the gun's range (m)").toBe(WEAPONS.pistol.range);
    expect(hypot3(r.looks[0]!.ray.eyeX - expected.nearest.x, r.looks[0]!.ray.eyeY - expected.nearest.y, r.looks[0]!.ray.eyeZ - expected.nearest.z), "the look starts at the ray's point nearest his torso (m)").toBeLessThan(1e-9);
    expect(r.shots.length, "rays fired").toBe(1);
    expect(hypot3(r.shots[0]!.ray.eyeX - GUEST_AT.x, r.shots[0]!.ray.eyeY - GUEST_AT.y, r.shots[0]!.ray.eyeZ - GUEST_AT.z), "the ray leaves his torso (m)").toBeLessThan(1e-9);
    expect(angleBetween(r.shots[0]!.ray, Object.assign(new LookRay(), { dirX: expected.dir.x, dirY: expected.dir.y, dirZ: expected.dir.z })), "the ray's angle off the way to the point (rad)").toBeLessThanOrEqual(WEAPONS.pistol.cone + 1e-9);
    expect(hypot3(aim.dirX - expected.dir.x, aim.dirY - expected.dir.y, aim.dirZ - expected.dir.z), "the aim rewritten to that direction").toBeLessThan(1e-9);
  });

  it("when a guest fires, then the act sent has its eye at his torso and its direction toward the point the ray met, and nothing is carried out on his machine", () => {
    const r = rig(true);
    r.met.along = meeting;
    const aim = cursorRay();
    const expected = towardMeeting(cursorRay(), meeting);
    const far = r.acts.shootLocal(aim, WEAPONS.pistol);
    expect(r.sent.length, "acts sent").toBe(1);
    const act = r.sent[0]!;
    expect(act.kind, "kind").toBe(ACT.shot);
    expect(hypot3(act.eyeX - GUEST_AT.x, act.eyeY - GUEST_AT.y, act.eyeZ - GUEST_AT.z), "the act's eye from his torso (m)").toBeLessThan(1e-9);
    expect(hypot3(act.dirX - expected.dir.x, act.dirY - expected.dir.y, act.dirZ - expected.dir.z), "the act's direction off the way to the point").toBeLessThan(1e-9);
    expect(far, "the tracer runs to the point (m)").toBeCloseTo(expected.length, 9);
    expect(r.shots.length, "carried out locally").toBe(0);
  });

  it("when nothing is under the cursor inside the gun's range, then the shot goes from his torso toward the ray's point at that range", () => {
    const r = rig(true);
    const expected = towardMeeting(cursorRay(), WEAPONS.rifle.range);
    const far = r.acts.shootLocal(cursorRay(), WEAPONS.rifle);
    expect(r.looks[0]!.range, "looked within the gun's range (m)").toBe(WEAPONS.rifle.range);
    const act = r.sent[0]!;
    expect(hypot3(act.dirX - expected.dir.x, act.dirY - expected.dir.y, act.dirZ - expected.dir.z), "the act's direction off the way to the ray's point at that range").toBeLessThan(1e-9);
    expect(far, "the tracer runs that far from the torso (m)").toBeCloseTo(expected.length, 9);
  });

  /** The aim ray's point nearest the torso (10, 1, 20) is (10.5, 1.4, 20), the target 15 m on at (10.5, 1.4, 35); his hand is in front of his chest and beside it. */
  const handAt = { x: 10.3, y: 1.3, z: 20.3 };
  const target = { x: 10.5, y: 1.4, z: 35 };
  const aimPastTorso = (): LookRay => Object.assign(new LookRay(), { eyeX: 10.5, eyeY: 1.4, eyeZ: 0, dirZ: 1 });
  /** The unit vector from the hand to the target, and the tip 0.4 m along it. */
  const handToTarget = (): { dir: { x: number; y: number; z: number }; tip: { x: number; y: number; z: number } } => {
    const length = hypot3(target.x - handAt.x, target.y - handAt.y, target.z - handAt.z);
    const dir = { x: (target.x - handAt.x) / length, y: (target.y - handAt.y) / length, z: (target.z - handAt.z) / length };
    return { dir, tip: { x: handAt.x + dir.x * 0.4, y: handAt.y + dir.y * 0.4, z: handAt.z + dir.z * 0.4 } };
  };

  it("when the host's own player fires with a gun in hand, then the gun is laid on the target, the ray starts at its tip on the hand-to-target line, and goes to the target within the gun's cone", () => {
    const r = rig();
    r.places.set(HOST, GUEST_AT);
    r.gun.hand = handAt;
    r.met.along = 15;
    const { dir, tip } = handToTarget();
    const sight = Object.assign(new LookRay(), { dirX: dir.x, dirY: dir.y, dirZ: dir.z });
    r.acts.shootLocal(aimPastTorso(), WEAPONS.pistol);
    expect(r.shots.length, "rays fired").toBe(1);
    const ray = r.shots[0]!.ray;
    expect(hypot3(ray.eyeX - tip.x, ray.eyeY - tip.y, ray.eyeZ - tip.z), "the ray's start from the gun's tip (m)").toBeLessThan(1e-9);
    expect(angleBetween(ray, sight), "the ray's angle off the barrel's line (rad)").toBeLessThanOrEqual(WEAPONS.pistol.cone + 1e-9);
  });

  it("when the target is nearer his torso than the gun's tip is (a point-blank target), then the ray starts at his torso on his side, toward the target", () => {
    const r = rig(true);
    r.gun.hand = { x: 10.3, y: 1.3, z: 20.1 };
    r.gun.tip = 0.6;
    r.met.along = 0.3;
    r.acts.shootLocal(aimPastTorso(), WEAPONS.pistol);
    const act = r.sent[0]!;
    expect(hypot3(act.eyeX - GUEST_AT.x, act.eyeY - GUEST_AT.y, act.eyeZ - GUEST_AT.z), "the act's eye from his torso (m)").toBeLessThan(1e-9);
    expect(act.dirZ, "the act's direction goes forward, toward the target (z)").toBeGreaterThan(0);
  });

  it("when a wall stands between his torso and the gun's tip (he is pressed against it), then the ray starts at his torso and the tip's side of the wall is not used", () => {
    const r = rig(true);
    r.gun.hand = handAt;
    r.wallsAtZ.push(20.2);
    r.met.along = 15;
    r.acts.shootLocal(aimPastTorso(), WEAPONS.pistol);
    const act = r.sent[0]!;
    expect(hypot3(act.eyeX - GUEST_AT.x, act.eyeY - GUEST_AT.y, act.eyeZ - GUEST_AT.z), "the act's eye from his torso (m)").toBeLessThan(1e-9);
    const companion = rig(true);
    companion.gun.hand = handAt;
    companion.met.along = 15;
    companion.acts.shootLocal(aimPastTorso(), WEAPONS.pistol);
    expect(hypot3(companion.sent[0]!.eyeX - GUEST_AT.x, companion.sent[0]!.eyeY - GUEST_AT.y, companion.sent[0]!.eyeZ - GUEST_AT.z), "companion: with no wall the eye is the tip, off his torso (m)").toBeGreaterThan(0.3);
  });

  it("when a guest fires with a gun in hand, then the act's eye is the gun's tip and its direction is along the barrel to the target", () => {
    const r = rig(true);
    r.gun.hand = handAt;
    r.met.along = 15;
    r.acts.shootLocal(aimPastTorso(), WEAPONS.pistol);
    const act = r.sent[0]!;
    const { dir, tip } = handToTarget();
    expect(hypot3(act.eyeX - tip.x, act.eyeY - tip.y, act.eyeZ - tip.z), "the act's eye from the tip (m)").toBeLessThan(1e-9);
    expect(hypot3(act.dirX - dir.x, act.dirY - dir.y, act.dirZ - dir.z), "the act's direction off the barrel's line").toBeLessThan(1e-9);
  });

  it("when the target is behind him, then he is turned to it; when it is a quarter turn to his side or ahead of him, he is not", () => {
    const turnsFor = (eyeX: number, eyeZ: number, dirX: number, dirZ: number, along: number): number => {
      const r = rig();
      r.places.set(HOST, GUEST_AT);
      r.met.along = along;
      r.acts.shootLocal(Object.assign(new LookRay(), { eyeX, eyeY: 1.3, eyeZ, dirX, dirZ }), WEAPONS.pistol);
      return r.turned.length;
    };
    expect(turnsFor(10, 40, 0, -1, 30), "a target 10 m behind him: turns").toBe(1);
    expect(turnsFor(10, 0, 0, 1, 30), "a target 10 m ahead: does not").toBe(0);
    expect(turnsFor(-10, 20, 1, 0, 15), "a target 15 m to his side, a quarter turn: does not").toBe(0);
  });

  it("when a guest's centred shot has the camera line 1.2 m off his torso, then it is looked along all the same, and the act sent has its eye at his torso and its direction toward what the centre ray met", () => {
    const r = rig(true);
    r.met.along = 15;
    const aim = Object.assign(new LookRay(), { eyeX: 11.2, eyeY: 1, eyeZ: 0, dirZ: 1 });
    const expected = towardMeeting(aim, 15);
    r.acts.shootLocal(aim, WEAPONS.pistol);
    expect(r.looks.length, "looks along the centre ray").toBe(1);
    const act = r.sent[0]!;
    expect(hypot3(act.eyeX - GUEST_AT.x, act.eyeY - GUEST_AT.y, act.eyeZ - GUEST_AT.z), "the act's eye from his torso (m)").toBeLessThan(1e-9);
    expect(hypot3(act.dirX - expected.dir.x, act.dirY - expected.dir.y, act.dirZ - expected.dir.z), "the act's direction off the way to what the ray met").toBeLessThan(1e-9);
  });
});

/** Three players on foot at the points `places` names; punches on them noted. */
function crowdOfPlayers() {
  const places = new Map<number, ActorPlace>([[HOST, { x: 0, y: 1, z: 0, heading: 0, velocityX: 0, velocityZ: 0 }], [VICTIM, { x: 0, y: 1, z: 1, heading: 0, velocityX: 0, velocityZ: 0 }]]);
  const struck: { victim: number; knockedOut: boolean }[] = [];
  const blows = new PlayerBlows({
    actorPlace: (actor, out) => {
      const place = places.get(actor);
      if (place) Object.assign(out, place);
      return place !== undefined;
    },
    cars: () => [0, 1, 2],
    strikeActor: (victim, _dirX, _dirZ, knockedOut) => void struck.push({ victim, knockedOut }),
  });
  return { places, struck, blows };
}

describe("given another player on foot a metre ahead of a puncher", () => {
  it("when the puncher punches him three times inside ten seconds, then he is staggered by the first two and knocked out by the third", () => {
    const { struck, blows } = crowdOfPlayers();
    for (const now of [0, 1, 2]) expect(blows.punch(HOST, 0, 0, 0, 0, 1, now), `punch at ${now} s`).toBe(true);
    expect(struck.length, "blows landed").toBe(3);
    expect(firstMismatch(struck.map((blow) => (blow.victim === VICTIM && blow.knockedOut ? 1 : 0)), [0, 0, 1]), "which blows knocked him out").toBeUndefined();
  });

  it("when he stands 1.8 m off, then a fist does not reach him and a baseball bat does, and the second blow with it knocks him out", () => {
    const { places, struck, blows } = crowdOfPlayers();
    places.set(VICTIM, { x: 0, y: 1, z: 1.8, heading: 0, velocityX: 0, velocityZ: 0 });
    expect(blows.punch(HOST, 0, 0, 0, 0, 1, 0), "a fist").toBe(false);
    for (const now of [0, 1]) expect(blows.punch(HOST, 0, 0, 0, 0, 1, now, blowOf(HELD.bat)), `the bat at ${now} s`).toBe(true);
    expect(struck.map((blow) => blow.knockedOut).join(), "which blow knocked him out").toBe("false,true");
  });

  it("when the punches are more than ten seconds apart, then none knocks him out", () => {
    const { struck, blows } = crowdOfPlayers();
    for (const now of [0, 11, 22]) blows.punch(HOST, 0, 0, 0, 0, 1, now);
    expect(struck.length, "blows landed").toBe(3);
    expect(struck.some((blow) => blow.knockedOut), "a knock-out").toBe(false);
  });

  it("when he stands behind the puncher or out of reach, on the roof over him, or is the puncher, then no player takes the punch", () => {
    const { places, struck, blows } = crowdOfPlayers();
    expect(blows.punch(HOST, 0, 0, 0, 0, -1, 0), "punching away from him").toBe(false);
    places.set(VICTIM, { x: 0, y: 13, z: 1, heading: 0, velocityX: 0, velocityZ: 0 });
    expect(blows.punch(HOST, 0, 0, 0, 0, 1, 0), "punching the man 12 m over him").toBe(false);
    places.set(VICTIM, { x: 0, y: 1, z: 3, heading: 0, velocityX: 0, velocityZ: 0 });
    expect(blows.punch(HOST, 0, 0, 0, 0, 1, 0), "punching past reach").toBe(false);
    places.delete(VICTIM);
    expect(blows.punch(HOST, 0, 0, 0, 0, 1, 0), "punching only himself").toBe(false);
    expect(struck.length, "blows landed").toBe(0);
  });
});

describe("given a guest sprinting along +z whose body the host sees 1.75 m behind him (0.25 s old), firing from a gun's tip 0.7 m ahead of his torso", () => {
  /** The act of a shot from (10 + `across`, 1.3, 20.7) along `dir`, and a rig with the guest at the host's view of him. */
  const sprintShot = (across: number, dir: { x: number; y: number; z: number }): ReturnType<typeof rig> => {
    const r = rig();
    r.places.set(GUEST, { ...GUEST_AT, z: GUEST_AT.z - 1.75 });
    const act = actAt(ACT.shot, PISTOL_SLOT, across, dir);
    act.eyeY = 1.3;
    act.eyeZ = GUEST_AT.z + 0.7;
    r.acts.hear(GUEST, act);
    return r;
  };

  it("when he fires along his run, then the host carries it out, the ray starting at the tip the act names (z 20.7)", () => {
    const r = sprintShot(0, { x: 0, y: 0, z: 1 });
    expect(r.shots.length, "rays fired").toBe(1);
    expect(r.shots[0]!.ray.eyeZ, "the ray starts at the act's eye (z)").toBeCloseTo(GUEST_AT.z + 0.7, 9);
  });

  it("when he fires at 90 degrees to his run, then the host carries it out; a line 3 m from the host's view of his torso is refused", () => {
    expect(sprintShot(0, { x: 1, y: 0, z: 0 }).shots.length, "rays fired at 90 degrees to the run").toBe(1);
    const off = rig();
    off.places.set(GUEST, { ...GUEST_AT, z: GUEST_AT.z - 1.75 });
    const act = actAt(ACT.shot, PISTOL_SLOT, 3, { x: 0, y: 0, z: 1 });
    act.eyeY = 1;
    act.eyeZ = GUEST_AT.z - 1.75;
    off.acts.hear(GUEST, act);
    expect(off.shots.length, "rays fired along a line 3 m off his torso").toBe(0);
  });
});

describe("given a guest's shot act whose line runs through the body the host sees", () => {
  /** An act whose eye is `back` m behind his torso (10, 1, 20) along +z on a line through it. */
  const lineThroughHim = (back: number): Act => {
    const act = actAt(ACT.shot, PISTOL_SLOT, 0);
    act.eyeX = GUEST_AT.x;
    act.eyeY = GUEST_AT.y;
    act.eyeZ = GUEST_AT.z - back;
    return act;
  };

  it("when the eye is 2 m behind him, then it is carried out; when it is 40 m behind him on the same line, then it is carried out too, from the line's point nearest his torso", () => {
    const near = rig();
    near.acts.hear(GUEST, lineThroughHim(2));
    expect(near.shots.length, "rays from an eye 2 m behind him").toBe(1);
    const far = rig();
    far.acts.hear(GUEST, lineThroughHim(40));
    expect(far.shots.length, "rays from an eye 40 m behind him").toBe(1);
    expect(far.shots[0]!.ray.eyeZ, "they start at the point nearest his torso, not 40 m behind").toBeCloseTo(GUEST_AT.z, 6);
  });

  it("when the line passes his torso but its start is 8 m ahead of him, then nothing is fired; with the start 2 m ahead it is", () => {
    const ahead = (start: number): Act => {
      const act = actAt(ACT.shot, PISTOL_SLOT, 0);
      act.eyeX = GUEST_AT.x;
      act.eyeY = GUEST_AT.y;
      act.eyeZ = GUEST_AT.z + start;
      return act;
    };
    const far = rig();
    far.acts.hear(GUEST, ahead(8));
    expect(far.shots.length, "rays from a start 8 m ahead of him").toBe(0);
    const near = rig();
    near.acts.hear(GUEST, ahead(2));
    expect(near.shots.length, "rays from a start 2 m ahead of him").toBe(1);
  });

  it("when a wall stands between his torso and the ray's start, then nothing is fired; with no wall it is", () => {
    const walled = rig();
    walled.wallsAtZ.push(21);
    walled.acts.hear(GUEST, lineThroughHim(-2));
    expect(walled.shots.length, "rays from a start behind a wall").toBe(0);
    const open = rig();
    open.acts.hear(GUEST, lineThroughHim(-2));
    expect(open.shots.length, "rays from the same start with no wall").toBe(1);
  });
});
