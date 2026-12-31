import { sinCosAt } from "../../kernel/physics-core.js";
import { WALKER_CAPACITY } from "./civilian-crowd-constants.ts";

/** The bodies on foot the crowd makes room for, refilled by the engine before each crowd step: players, who can shove a civilian, and bodies that give no way but never shove (the law's foot cops, the ambulance's medics). */
export class CrowdWalkers {
  count = 0;
  readonly x = new Float32Array(WALKER_CAPACITY);
  readonly z = new Float32Array(WALKER_CAPACITY);
  readonly velocityX = new Float32Array(WALKER_CAPACITY);
  readonly velocityZ = new Float32Array(WALKER_CAPACITY);
  readonly shoves = new Uint8Array(WALKER_CAPACITY);
  /** The player each is, -1 for the law's and the ambulance's people. */
  readonly player = new Int16Array(WALKER_CAPACITY);
  /** The way somebody faces in, its [sin, cos] out (`sinCosAt`). */
  private readonly faces = new Float64Array(2);

  clear(): void {
    this.count = 0;
  }

  /** A player on foot: a shove of his is a push event. */
  add(x: number, z: number, velocityX: number, velocityZ: number, player = -1): void {
    this.place(x, z, velocityX, velocityZ, 1, player);
  }

  /** The row of player `player`, -1 while he is not on foot. */
  rowOf(player: number): number {
    for (let row = 0; row < this.count; row++) if (this.player[row] === player) return row;
    return -1;
  }

  /** A body civilians step round and may bump, but whose contact is no push event. */
  addBody(x: number, z: number, velocityX: number, velocityZ: number, player = -1): void {
    this.place(x, z, velocityX, velocityZ, 0, player);
  }

  /** The pram whoever is drawn in row `row` pushes, `ahead` m before her, as `addBody`: read from the rows here, since each number handed over is boxed. */
  addPram(row: number, ahead: number, x: Float32Array, z: Float32Array, yaw: Float32Array, velocityX: Float32Array, velocityZ: Float32Array): void {
    if (this.count === WALKER_CAPACITY) return;
    this.faces[0] = yaw[row]!;
    sinCosAt(this.faces, 0);
    this.player[this.count] = -1;
    this.x[this.count] = x[row]! + ahead * this.faces[0]!;
    this.z[this.count] = z[row]! + ahead * this.faces[1]!;
    this.velocityX[this.count] = velocityX[row]!;
    this.velocityZ[this.count] = velocityZ[row]!;
    this.shoves[this.count++] = 0;
  }

  private place(x: number, z: number, velocityX: number, velocityZ: number, shoves: number, player: number): void {
    if (this.count === WALKER_CAPACITY) return;
    this.player[this.count] = player;
    this.x[this.count] = x;
    this.z[this.count] = z;
    this.velocityX[this.count] = velocityX;
    this.velocityZ[this.count] = velocityZ;
    this.shoves[this.count++] = shoves;
  }
}
