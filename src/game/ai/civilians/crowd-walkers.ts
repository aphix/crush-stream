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
