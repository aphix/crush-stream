import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { driverLook, OUTFIT, type DriverLook } from "./driver-look.ts";
import { BODY_VERTICES } from "./dummy-bodies.ts";
import { COP_LOOK, DRESS_DECALS, ELDER_LOOK, GUARD_LOOK, VIP_LOOK } from "./dummy-dress.ts";
import { restFits } from "./dummy-fit.ts";
import { BELT_BOTTOM, hangingFit, SUIT_HANG } from "./dummy-garments.ts";
import { surfaceZ } from "./dummy-loft.ts";
import { drawnRows as drawn, posture, turn, type Drawn } from "./dummy-pose.test-util.ts";
import { figureIn, posedOf } from "./dummy-posed.test-util.ts";
import { LEFT_ARM, LEFT_FOOT, LEFT_LEG, RIGHT_FOOT, RIGHT_LEG, ROLE, type Fit } from "./dummy-rig.ts";

/** A holster's vertices hang this far (m) under the belt's bottom; the belt and its pouches end above it. */
const UNDER_BELT = 0.03;
/** The furthest (m) a tie may stand off the chest it hangs on: its half thickness plus its gap. */
const TIE_OFF_CHEST = 0.03;
/** The furthest (m) a worn piece's vertex may lie from the body under it: the patch's half width on the sleeve, a shoe's toe past the foot's last vertex. */
const ON_BODY = 0.06;
/** A colour this dark (each linear channel) reads as black cloth (the reference aide's charcoal black; the cop's navy is 0.067 in blue), this bright as white. */
const BLACK = 0.05;
const WHITE = 0.8;

/** The nape, a suit's collar behind: half its width (m), and its heights (m) from the shoulder blades up to the jacket's neckline. */
const NAPE_HALF = 0.06;
const NAPE = [1.34, 1.465] as const;

/** How far to the side (m) a collar may reach over the neckline of the president's turned head: 0.183 on him, 0.208 where its tips stood out over his shoulders. */
const COLLAR_REACH = 0.19;

const CIVILIAN: DriverLook = { ...driverLook(1, 0), woman: false };

const ofRole = (rows: readonly Drawn[], role: number) => rows.filter((row) => row.wear && row.role === role);
/** How far (m) the worn vertex furthest from the body lies from the nearest body vertex riding `bone`. */
function furthestOff(worn: readonly Drawn[], rows: readonly Drawn[], bone: number): number {
  const body = rows.filter((row) => !row.wear && row.bone === bone);
  return Math.max(...worn.map((piece) => Math.min(...body.map((row) => row.at.distanceTo(piece.at)))));
}

describe("given the uniformed kinds' wear", () => {
  it("when a cop and a civilian man stand, then the cop wears a holster under the belt on his gun hand's side, pouches on the belt's front, a badge on his left breast and a patch on his right sleeve, and the civilian none of them", () => {
    const holster = (rows: readonly Drawn[]) => ofRole(rows, ROLE.BELT).filter((row) => row.at.y < BELT_BOTTOM - UNDER_BELT);
    const cop = drawn(true, COP_LOOK).rows;
    const civilian = drawn(false, CIVILIAN).rows;
    expect(holster(cop).length, "the cop has a holster").toBeGreaterThan(0);
    expect(holster(cop).every((row) => row.at.x < 0), "on his right (-x), the gun hand's side").toBeTruthy();
    expect(ofRole(cop, ROLE.BELT).some((row) => row.at.x > 0 && row.at.y > BELT_BOTTOM - UNDER_BELT), "pouches on the belt's left").toBeTruthy();
    expect(ofRole(cop, ROLE.BADGE).length > 0 && ofRole(cop, ROLE.BADGE).every((row) => row.at.x > 0 && row.at.y > 1.15), "a badge on his left breast").toBeTruthy();
    expect(ofRole(cop, ROLE.PATCH).length > 0 && ofRole(cop, ROLE.PATCH).every((row) => row.at.x < -0.2), "a patch on his right sleeve").toBeTruthy();
    expect(holster(civilian).length, "no holster on a civilian").toBe(0);
    expect(ofRole(civilian, ROLE.BADGE).length + ofRole(civilian, ROLE.PATCH).length, "no badge or patch on a civilian").toBe(0);
  });

  it("when the cop raises his right arm and bends both knees, then the patch stays on his sleeve and each dress shoe on its own foot", () => {
    const raised = drawn(true, COP_LOOK, posture({ [LEFT_ARM]: turn(new THREE.Vector3(0, 0, 1), -80), [LEFT_LEG + 1]: turn(new THREE.Vector3(1, 0, 0), 70), [RIGHT_LEG + 1]: turn(new THREE.Vector3(1, 0, 0), 70), [LEFT_FOOT]: turn(new THREE.Vector3(1, 0, 0), 70), [RIGHT_FOOT]: turn(new THREE.Vector3(1, 0, 0), 70) })).rows;
    expect(furthestOff(ofRole(raised, ROLE.PATCH), raised, LEFT_ARM), `the patch is ${furthestOff(ofRole(raised, ROLE.PATCH), raised, LEFT_ARM).toFixed(3)} m off the raised arm`).toBeLessThan(ON_BODY);
    for (const foot of [LEFT_FOOT, RIGHT_FOOT]) {
      const shoe = [...ofRole(raised, ROLE.SHOE), ...ofRole(raised, ROLE.SOLE)].filter((row) => row.bone === foot);
      expect(shoe.length, `a shoe rides foot ${foot}`).toBeGreaterThan(0);
      expect(furthestOff(shoe, raised, foot), `the shoe on foot ${foot} is ${furthestOff(shoe, raised, foot).toFixed(3)} m off its foot`).toBeLessThan(ON_BODY);
    }
  });

  it("when the guard and the cop stand, then the guard draws the cop's body and kit at the same places, in black, without the police patch and with sunglasses", () => {
    const cop = drawn(true, COP_LOOK);
    const guard = drawn(false, GUARD_LOOK);
    const key = (row: Drawn) => `${row.role}:${row.at.x.toFixed(5)},${row.at.y.toFixed(5)},${row.at.z.toFixed(5)}`;
    const [copKeys, guardKeys] = [new Set(cop.rows.map(key)), new Set(guard.rows.map(key))];
    const copOnly = cop.rows.filter((row) => !guardKeys.has(key(row)));
    const guardOnly = guard.rows.filter((row) => !copKeys.has(key(row)));
    expect(guard.rows.length - guardOnly.length, "the guard shares the cop's body and kit").toBeGreaterThan(BODY_VERTICES);
    expect(copOnly.length > 0 && copOnly.every((row) => row.role === ROLE.PATCH), "all the cop has that the guard lacks is the police patch").toBeTruthy();
    expect(guardOnly.length > 0 && guardOnly.every((row) => row.role === ROLE.EYES), "all the guard adds is his sunglasses").toBeTruthy();
    const shirt = guard.mesh.colourOf(0, ROLE.SHIRT, new THREE.Color());
    expect(Math.max(shirt.r, shirt.g, shirt.b), `the guard's shirt is black, not the cop's navy: #${shirt.getHexString()}`).toBeLessThan(BLACK);
  });

  for (const suit of [
    { name: "president", look: VIP_LOOK, build: "portly" },
    { name: "older man", look: ELDER_LOOK, build: "man" },
  ] as const) {
    it(`when the ${suit.name} stands in his suit, then a white collar and a tie rest on his chest as his jacket hangs, and dress shoes cover his feet`, () => {
      const { mesh, rows } = drawn(false, suit.look);
      const fit: Fit = hangingFit(restFits()[suit.build], SUIT_HANG);
      const tie = ofRole(rows, ROLE.TIE);
      expect(tie.length, "a tie").toBeGreaterThan(0);
      const worst = Math.max(...tie.map((row) => Math.abs(row.at.z - surfaceZ(fit, 0, row.at.y))));
      expect(worst, `the tie stands up to ${worst.toFixed(3)} m off his chest`).toBeLessThan(TIE_OFF_CHEST);
      expect(ofRole(rows, ROLE.COLLAR).length, "a collar").toBeGreaterThan(0);
      const collar = mesh.colourOf(0, ROLE.COLLAR, new THREE.Color());
      expect(Math.min(collar.r, collar.g, collar.b), `a white collar: #${collar.getHexString()}`).toBeGreaterThan(WHITE);
      expect(ofRole(rows, ROLE.SOLE).length > 0 && ofRole(rows, ROLE.SHOE).length > 0, "dress shoes").toBeTruthy();
    });

    // mutation: sed -i 's/\["round", 180, 1.\(47\|508\)\]\],/["round", 180, 1.42]],/' src/game/present/dummy-lapel.ts
    it(`when the ${suit.name}'s suit is read from behind, then his white collar is a rim at the neck: none of it is lower down his back, and the blazer's collar goes over its foot`, () => {
      const nape = drawn(false, suit.look).rows.filter((row) => Math.abs(row.at.x) < NAPE_HALF && row.at.z < 0 && row.at.y > NAPE[0]);
      const collar = nape.filter((row) => row.wear && row.role === ROLE.COLLAR);
      expect(collar.some((row) => row.at.y > NAPE[1]), "the rim over the neckline").toBe(true);
      const foot = Math.min(...collar.map((row) => row.at.y));
      // The president's went 7 cm down, 17 mm outside his jacket: a white patch on his back.
      expect(foot, "the lowest of the collar behind him (m)").toBeGreaterThan(NAPE[1]);
      const blazer = nape.filter((row) => row.wear && row.role === ROLE.SHIRT);
      expect(Math.max(...blazer.map((row) => row.at.y)), "the top of the blazer's collar behind him, over the shirt collar's foot (m)").toBeGreaterThan(foot);
      expect(Math.min(...blazer.map((row) => row.at.z)), "...and outside it (m)").toBeLessThan(Math.min(...collar.map((row) => row.at.z)));
    });
  }
});

describe("given the president with his head turned as far as it goes", () => {
  // mutation: sed -i 's/rowOver(ends, LAYER.front)/rowOver(ends, 0.15)/' src/game/present/dummy-lapel.ts
  it("when he looks to either side, then no point of his collar over the jacket's neckline stands out over his shoulder: his neck, deeper than wide, turns the collar's depth to the side", () => {
    const collar = ofRole(drawn(false, VIP_LOOK).rows, ROLE.COLLAR).map((row) => row.index);
    for (const pose of ["head-left", "head-right"] as const) {
      const { position } = posedOf(figureIn(pose, false, VIP_LOOK));
      const over = collar.filter((v) => position[v * 3 + 1]! > NAPE[1]);
      expect(over.length, `${pose}: collar points over the neckline`).toBeGreaterThan(0);
      expect(Math.max(...over.map((v) => Math.abs(position[v * 3]!))), `${pose}: how far to the side the collar reaches (m)`).toBeLessThan(COLLAR_REACH);
    }
  });
});

describe("given a woman in the suit", () => {
  it("when the suit's decal layers are read, then none paints collar-white: her shirt V is the shell the man's is, and a painted one over it is the sawtooth edge", () => {
    for (const layer of [1, 4, 5]) expect(DRESS_DECALS[layer]!.filter((decal) => decal.paint === ROLE.COLLAR).length, `decal layer ${layer}: marks painted collar-white`).toBe(0);
  });

  it("when she stands in the suit, then a white shirt V rests on her chest and a woman not in the suit has none", () => {
    const woman: DriverLook = { ...CIVILIAN, woman: true };
    expect(ofRole(drawn(false, { ...woman, outfit: OUTFIT.SUIT }).rows, ROLE.COLLAR).length, "collar-white vertices in her suit: the front's ten rows of five and the collar's four of 25").toBe(150);
    expect(ofRole(drawn(false, woman).rows, ROLE.COLLAR).length, "collar-white vertices in her top").toBe(0);
  });
});
