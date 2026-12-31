import * as THREE from "three";
import { CarCore, CRACK_CENTRE, type ExitPane, type GlassName, type GlassPane, POKE, REST_BOX } from "./car-core.ts";

/**
 * A car's panes as events and queries: a pane cracks or shatters (its frame's distortion in `CarParts.evaluateBreakage`, a thrown
 * torso, a net state), and reports its state and world centre.
 */
export abstract class CarGlass extends CarCore {
  /** Pane `g` bursts: hidden, its shards thrown from where it stood at the car's velocity there, or at its door's or lid's own once that has torn off (`onGlass`). */
  protected shatterGlass(g: GlassPane): void {
    g.state = "shattered";
    g.mesh.visible = false;
    this.group.updateMatrixWorld();
    const origin = new THREE.Vector3();
    g.mesh.getWorldPosition(origin);
    origin.y += 0.12;
    const torn = this.parts.find((p) => p.detached && p.object === g.mesh.parent);
    const vel = torn ? torn.velocity.clone() : this.pointVelocity(origin, new THREE.Vector3());
    vel.y += 1.5 + Math.abs(this.angular.x) * 2;
    this.onGlass?.(origin, vel, 56);
  }

  /** Pane `g` cracks from `spot` (`crackSpot`) out: the crack map over its tint. Every crack goes through here (the frame's distortion, a thrown torso, a net state). */
  protected crackGlass(g: GlassPane, spot = CRACK_CENTRE): void {
    g.state = "cracked";
    this.seatCrack(g, spot);
    this.wearGlass(g, "cracked");
  }

  /** A bullet, a ball or a blow struck pane `name` at `spot` (`crackSpot`): `hitGlass`, and told as a poke (a torso's hit the recorder hears of as a part hit). */
  shootGlass(name: GlassName, spot = CRACK_CENTRE): void {
    this.poked?.(this, POKE.glass, this.glassPanes.findIndex((pane) => pane.name === name), spot, 0);
    this.hitGlass(name, spot);
  }

  /**
   * A thrown driver's torso struck pane `name` (`RagdollSystem`): an intact pane cracks and holds, a cracked one (by a
   * torso or by its frame's distortion) shatters. False if it was already gone. Authority only, as `smashGlass`.
   */
  hitGlass(name: GlassName, spot = CRACK_CENTRE): boolean {
    for (const g of this.glassPanes) {
      if (g.name !== name) continue;
      if (g.state === "shattered") return false;
      if (g.state === "intact") this.crackGlass(g, spot);
      else this.shatterGlass(g);
      return true;
    }
    return false;
  }

  /** Every pane's state, 2 bits each in `GLASS_NAMES` order: 0 intact, 1 cracked, 2 shattered (the net state's `glass`). */
  glassBits(): number {
    let glass = 0;
    for (let i = 0; i < this.glassPanes.length; i++) {
      const s = this.glassPanes[i]!.state;
      glass |= (s === "cracked" ? 1 : s === "shattered" ? 2 : 0) << (i * 2);
    }
    return glass;
  }

  /** Shatter pane `name` now (a driver thrown through it); false if it is already gone. Call it on the
   *  authority only: netplay carries the pane to clients in the glass bits. */
  smashGlass(name: GlassName): boolean {
    const g = this.glassPanes.find((p) => p.name === name);
    if (!g || g.state === "shattered") return false;
    this.shatterGlass(g);
    return true;
  }

  /** World centre of pane `name` on its current seat: a raked pane's bowed centre (`userData.centre`), else its rest shape's box centre: a dent bends the drawn pane, and a thrown driver's way out does not move with that. */
  glassWorld(name: GlassName, out: THREE.Vector3): THREE.Vector3 {
    const g = this.glassPanes.find((p) => p.name === name)!;
    const geo = g.mesh.geometry;
    g.mesh.updateWorldMatrix(true, false);
    const centre = geo.userData.centre as readonly [number, number, number] | undefined;
    if (centre) return out.fromArray(centre).applyMatrix4(g.mesh.matrixWorld);
    return REST_BOX.get(geo)!.getCenter(out).applyMatrix4(g.mesh.matrixWorld);
  }

  /** World centre of the opening pane `name` fills: `glassWorld` while its door is on the car, the empty doorway once the door is torn off (its glass lies wherever the door does). */
  exitWorld(name: ExitPane, out: THREE.Vector3): THREE.Vector3 {
    const { mesh, paint } = this.glassPanes.find((p) => p.name === name)!;
    if (paint === null || !this.doorParts[paint.door]!.detached) return this.glassWorld(name, out);
    this.body.updateWorldMatrix(true, false);
    return REST_BOX.get(mesh.geometry)!.getCenter(out).add(paint.origin).applyMatrix4(this.body.matrixWorld);
  }
}
