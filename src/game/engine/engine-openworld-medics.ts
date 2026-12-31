import { ACTIVITY, ACTIVITY_OPEN_ENDED } from "../ai/civilians/civilian-activity.ts";
import { LOOK, STRIDE_RADIANS_PER_METRE } from "../ai/civilians/civilian-crowd-constants.ts";
import { WEAR } from "../ai/civilians/civilian-marks.ts";
import { WINTER_WEAR } from "../ai/civilians/winter-wear.ts";
import { COP_LOOK } from "../ai/openworld-crime/crime-constants.ts";
import { OFF_THE_STREET } from "../present/roof-floors.ts";
import type { CrewPose } from "../ai/civilians/city-transit.ts";
import type { CrowdWalkers } from "../ai/civilians/crowd-walkers.ts";
import { createCrowdPoses, type CrowdPoses } from "../ai/civilians/crowd-poses.ts";
import { AMBULANCE } from "../ai/openworld-traffic/ambulance.ts";
import { ATTIRE } from "../present/civilian-art-constants.ts";
import { dressOfLook, dressOfRow } from "../present/civilian-dress.ts";
import type { DriverLook } from "../present/driver-look.ts";
import type { CrowdSight } from "../present/civilian-art.ts";
import { BODY_KIND, type BodyFrame } from "../net/body-codec.ts";
import type { DrawnPeople } from "./drawn-met.ts";
import { writePoseRows } from "./openworld-shared.ts";
import { MEDICS_COUNT } from "./people-index.ts";

/** Paramedics who kneel by the one run down before they carry her off (`AmbulanceCrew`): one each side of them, this far off (m). `collector`: the rubbish truck's man; `officer`: the one who sees to a player in a cell, the last of the `count` figures. */
export const MEDICS = { count: MEDICS_COUNT, beside: 0.7, collector: 2, officer: 3 } as const;
/** How far the look search runs for an attire on a man or a woman before it gives up (every look word dresses the same way each time). */
const LOOK_SEARCH = 1 << 14;

type MedicArt = DrawnPeople & {
  update(poses: CrowdPoses, eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, held?: Uint8Array | null): void;
  dispose(): void;
};

/** The first look word at or after 1 that `dressOfLook` dresses in `attire`, a woman's when `woman`. */
function lookIn(attire: number, woman: boolean): number {
  const scratch: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
  const womanBit = woman ? 1 << LOOK.womanShift : 0;
  for (let hash = 1; hash < LOOK_SEARCH; hash++) {
    const look = (hash | womanBit) >>> 0;
    if (dressOfLook(look, scratch) === attire) return look;
  }
  return womanBit + 1;
}

/** The medics' poses for a frame where nobody steps them (up on a roof; a guest without the host's): while the ambulance is loading (`AMBULANCE.loading`, the traffic's), both kneel by the spot it was called to, one on each side along x, facing it; otherwise none is drawn. */
export function placeMedics(poses: CrowdPoses, atX: number, atZ: number, ambulanceState: number, wallDt: number, floor = 0): void {
  const atScene = ambulanceState === AMBULANCE.loading;
  for (let medic = 0; medic < MEDICS.collector; medic++) {
    const was = poses.shown[medic] === 1;
    poses.shown[medic] = atScene ? 1 : 0;
    if (!atScene) continue;
    const side = medic === 0 ? -1 : 1;
    poses.x[medic] = atX + side * MEDICS.beside;
    poses.z[medic] = atZ;
    poses.yaw[medic] = (-side * Math.PI) / 2;
    poses.speed[medic] = 0;
    poses.stride[medic] = 0;
    poses.activity[medic] = ACTIVITY.kneel;
    poses.activityClock[medic] = was ? poses.activityClock[medic]! + wallDt : 0;
    poses.activityLeft[medic] = ACTIVITY_OPEN_ENDED;
    poses.feetY[medic] = floor;
  }
}

/** Figure `at` for a frame, where `crew` has him; null: he is not out. */
function placeCrew(poses: CrowdPoses, at: number, crew: CrewPose | null): void {
  poses.shown[at] = crew === null ? 0 : 1;
  if (crew === null) return;
  poses.x[at] = crew.x;
  poses.z[at] = crew.z;
  poses.yaw[at] = crew.yaw;
  poses.speed[at] = crew.speed;
  poses.stride[at] = crew.walked * STRIDE_RADIANS_PER_METRE;
  poses.activity[at] = crew.speed > 0 ? ACTIVITY.none : ACTIVITY.idle;
  poses.activityLeft[at] = ACTIVITY_OPEN_ENDED;
  poses.feetY[at] = 0;
}

/** The ambulance's crew at a scene and the rubbish truck's man at his bins (host and solo only: the traffic is theirs), drawn by the crowd's art over poses of their own. */
export class OpenWorldMedics {
  readonly poses = createCrowdPoses(MEDICS.count);
  /** Where the ambulance that is out was called to: where the one run down lies, and the floor under them (m). */
  private sceneX = 0;
  private sceneZ = 0;
  private sceneY = 0;
  readonly art: MedicArt;
  /** 1 for a medic the others have gone on without at this scene. */
  private readonly taken = new Uint8Array(MEDICS.count);
  /** A guest has the host's medics in a fresh frame of people (`OpenWorldShared.poseRows` writes them): `place` leaves them. */
  heard = false;
  /** The ambulance's two are where its crew's step has them (`AmbulanceCrew`), not on their knees where `placeMedics` puts them. */
  walk = false;
  /** Who sits at the ambulance's wheel, as he is drawn. */
  driver: DriverLook;
  /** Whoever is called out now dresses for the cold (`dressesForCold`). */
  isCold = false;
  /** Where the rubbish truck's man is this frame, null while he rides. */
  crew: CrewPose | null = null;
  /** Where the officer who sees to a player in a cell is, null while nobody needs him. */
  officer: CrewPose | null = null;

  constructor(art: MedicArt) {
    this.art = art;
    for (let medic = 0; medic < MEDICS.collector; medic++) {
      this.poses.look[medic] = lookIn(ATTIRE.CASUAL, medic === 1);
      this.poses.marks[medic] = WEAR.crew;
    }
    this.driver = this.driverDressed();
    this.poses.look[MEDICS.collector] = lookIn(ATTIRE.DELIVERY, false);
    this.poses.look[MEDICS.officer] = COP_LOOK;
  }

  /** The first medic as his row has him: a new look, so whoever drew the old one sees that it changed. */
  private driverDressed(): DriverLook {
    const look: DriverLook = { woman: false, shirt: 0, pants: 0, hair: 0, hat: null, mustache: false };
    dressOfRow(this.poses, 0, look);
    return look;
  }

  /** The ambulance's crew dress for the weather while no ambulance is out, the rubbish truck's man while he is in it: nobody sees them change. */
  private dress(ambulanceState: number): void {
    const { marks } = this.poses;
    const wear = this.isCold ? WINTER_WEAR : 0;
    const wasDriver = marks[0]!;
    for (let medic = 0; medic < MEDICS.officer; medic++) if (medic === MEDICS.collector ? this.crew === null : ambulanceState === AMBULANCE.idle) marks[medic] = (marks[medic]! & ~WINTER_WEAR) | wear;
    if (marks[0] !== wasDriver) this.driver = this.driverDressed();
  }

  /** A call for someone down at (x, z) on a floor at `y` m: a client's crew go there when the host's log says an ambulance was `sent` (none is while one is already out). */
  call(x: number, z: number, sent: boolean, y = 0): void {
    if (sent) this.setScene(x, z, y);
  }

  /** The ambulance that is out was called to (x, z), a floor at `y` m: the crew kneel there while it loads (the host reads it from the traffic; calls waiting their turn change nothing). */
  setScene(x: number, z: number, y = 0): void {
    this.sceneX = x;
    this.sceneZ = z;
    this.sceneY = y;
  }

  /** The others go on without medic `medic`, whom a rope keeps from them: he has no place among them any more (his body is on the rope), and is back at the next scene. */
  take(medic: number): void {
    this.taken[medic] = 1;
    this.poses.shown[medic] = 0;
  }

  /** Whether the others have gone on without him at this scene. */
  isTaken(medic: number): boolean {
    return this.taken[medic] === 1;
  }

  /** Before each crowd step: every medic drawn on the street is a body cars stop for and civilians step round (not one up on a roof, nor the officer, who is indoors). */
  feed(walkers: CrowdWalkers): void {
    const { shown, x, z, feetY } = this.poses;
    for (let medic = 0; medic < MEDICS.officer; medic++) if (shown[medic] === 1 && feetY[medic]! < OFF_THE_STREET) walkers.addBody(x[medic]!, z[medic]!, 0, 0);
  }

  /** Host: the medics the art draws written into `out` as pose records (`MSG.bodies`). */
  writePoses(out: BodyFrame): void {
    writePoseRows(out, BODY_KIND.medic, this.poses, null, 0);
  }

  /** Where everybody is after `dt` s more: in the host's step, or once a guest's frame, unless he has the host's (`heard`). */
  place(ambulanceState: number, dt: number): void {
    this.dress(ambulanceState);
    if (this.heard) return;
    if (!this.walk) placeMedics(this.poses, this.sceneX, this.sceneZ, ambulanceState, dt, this.sceneY);
    placeCrew(this.poses, MEDICS.collector, this.crew);
    placeCrew(this.poses, MEDICS.officer, this.officer);
    for (let medic = 0; medic < MEDICS.officer; medic++) {
      if (medic === MEDICS.collector ? this.crew === null : ambulanceState !== AMBULANCE.loading) this.taken[medic] = 0;
      else if (this.taken[medic] === 1) this.poses.shown[medic] = 0;
    }
  }

  /** Draws them, but those a body stands for (`held`). */
  frame(eyeX: number, eyeZ: number, sight: CrowdSight, wallDt: number, held: Uint8Array | null = null): void {
    this.art.update(this.poses, eyeX, eyeZ, sight, wallDt, held);
  }

  dispose(): void {
    this.art.dispose();
  }
}
