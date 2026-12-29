import * as THREE from "three";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import type { DeformableCar } from "../vehicle/car.ts";
import { GARAGE_DOOR } from "../world/openworld/garage-bay.ts";
import { CANVAS_WHITE, canvasTexture } from "./lab-art.ts";
import { box, cyl, painted, type Piece } from "./prefab-pieces.ts";

/** Half the width (m) of the bodies put on the pickup's bed: a little over its walls'. */
const HALF_WIDTH = 0.88;
const BUS_WHITE = 0xe9ecef;
const BUS_BLUE = 0x1f5fa8;
const GLASS = 0x18212a;
const BOARD = 0xffa62b;
const TRUCK_GREEN = 0x2f6b46;
const TRUCK_RIB = 0x24553a;
const HOPPER = 0x15171a;
const HAZARD = 0xf2c21a;
const BEACON = 0xff7a18;
const SWEEPER_YELLOW = 0xe0a81c;
const SWEEPER_RIB = 0xb98814;
const BRISTLE = 0x3a3d40;
const TOW_BLUE = 0x1f4f8f;
const STEEL = 0x8b9299;
const DOOR_STEEL = 0x9aa3a8;
/** The leaf hangs this far (m) behind the front's face, of slats this tall (m). */
const DOOR_IN = 0.12;
const SLAT_TALL = 0.155;
const ORIGIN = new THREE.Vector3();
const SHELL_NAMES = ["service-bus", "service-truck", "service-sweeper", "service-tow"] as const;
const SWEEPER_SHELL = 2;
const TOW_SHELL = 3;

/** A body `HALF_WIDTH` either side of the car's middle with the side outline `points` (z forward, y up). */
function hull(points: readonly (readonly [number, number])[], colour: number, material: MaterialId): Piece {
  const outline = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const geometry = new THREE.ExtrudeGeometry(outline, { depth: 2 * HALF_WIDTH, bevelEnabled: false });
  return [geometry.rotateY(-Math.PI / 2).translate(HALF_WIDTH, 0, 0), colour, material];
}

/** A plate standing a finger proud of both sides, from z0 to z1 and y0 to y1. */
function bothSides(z0: number, z1: number, y0: number, y1: number, colour: number, material: MaterialId): Piece {
  return [box(2 * HALF_WIDTH + 0.03, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2), colour, material];
}

/** A city shuttle: a passenger body over the bed that reaches out over the cab, its door on the kerb side (-x), a lit board at its brow. */
function busBody(): Piece[] {
  return [
    hull([[-0.62, 0.8], [-0.62, 1.74], [0.38, 1.74], [0.05, 2.42], [-2.3, 2.42], [-2.34, 0.8]], BUS_WHITE, MAT.PAINTED_METAL),
    bothSides(-2.3, -0.64, 1.08, 1.2, BUS_BLUE, MAT.PAINTED_METAL),
    bothSides(-2.18, -1.76, 1.38, 2.05, GLASS, MAT.GLASS),
    bothSides(-1.68, -1.26, 1.38, 2.05, GLASS, MAT.GLASS),
    [box(0.04, 0.67, 0.42, HALF_WIDTH, 1.715, -0.93), GLASS, MAT.GLASS],
    [box(0.05, 1.22, 0.5, -HALF_WIDTH, 1.47, -0.93), GLASS, MAT.GLASS],
    [box(0.06, 1.22, 0.03, -HALF_WIDTH, 1.47, -0.93), BUS_WHITE, MAT.PAINTED_METAL],
    [box(1.2, 0.24, 0.04, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), GLASS, MAT.GLASS],
    [box(0.96, 0.11, 0.05, 0, 0, 0).rotateX(-0.44).translate(0, 2.08, 0.225), BOARD, MAT.PLASTIC],
    [box(1.3, 0.6, 0.03, 0, 1.74, -2.33), GLASS, MAT.GLASS],
    [box(0.8, 0.13, 0.7, 0, 2.48, -1.5), BUS_WHITE, MAT.PAINTED_METAL],
  ];
}

/** The ribbed tank over the bed of the rubbish truck and of the street sweeper, in their colours. */
function ribbedTank(colour: number, rib: number): Piece[] {
  const ribs = [-0.86, -1.2, -1.54, -1.88].map((z) => bothSides(z - 0.03, z + 0.03, 0.82, 2.12, rib, MAT.PAINTED_METAL));
  return [hull([[-0.62, 0.8], [-0.62, 1.95], [-0.78, 2.15], [-2, 2.15], [-2.45, 1.75], [-2.62, 1.02], [-2.38, 0.6], [-2.16, 0.6], [-2.16, 0.8]], colour, MAT.PAINTED_METAL), ...ribs];
}

/** A small rubbish truck: a ribbed compactor over the bed, its hopper open at the back, a beacon over the cab. */
function truckBody(): Piece[] {
  return [
    ...ribbedTank(TRUCK_GREEN, TRUCK_RIB),
    [box(1.5, 0.6, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), HOPPER, MAT.RUBBER],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [cyl(0.06, 0.07, 2.15, 2.28, 10).translate(0, 0, -0.86), BEACON, MAT.PLASTIC],
  ];
}

/** The street sweeper: the rubbish truck's tank in yellow, shut at the back, a suction mouth low across the nose with a hose up its kerb side, and a round brush before each front wheel. */
function sweeperBody(): Piece[] {
  const brush = (x: number): Piece[] => [
    [cyl(0.36, 0.26, 0.03, 0.17, 14).translate(x, 0, 1.98), BRISTLE, MAT.RUBBER],
    [cyl(0.15, 0.15, 0.17, 0.25, 12).translate(x, 0, 1.98), SWEEPER_RIB, MAT.PAINTED_METAL],
    [box(0.08, 0.16, 0.34, x * 0.8, 0.3, 1.86), STEEL, MAT.PAINTED_METAL],
  ];
  return [
    ...ribbedTank(SWEEPER_YELLOW, SWEEPER_RIB),
    [box(1.3, 0.5, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), SWEEPER_RIB, MAT.PAINTED_METAL],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [box(1.1, 0.24, 0.3, 0, 0.19, 1.9), SWEEPER_YELLOW, MAT.PAINTED_METAL],
    [box(1, 0.07, 0.26, 0, 0.055, 1.94), HOPPER, MAT.RUBBER],
    ...brush(-0.72),
    ...brush(0.72),
    [cyl(0.08, 0.08, 0.8, 1.9, 10).translate(-0.9, 0, -0.56), HOPPER, MAT.RUBBER],
    [cyl(0.07, 0.08, 2.15, 2.19, 10).translate(0, 0, -0.86), HOPPER, MAT.RUBBER],
  ];
}

/** The garage's tow truck: tool boxes over the bed's sides, a rack behind the cab, a winch, and an arm that reaches back to `TOW_ARM`, its hook hanging from the end. */
function towBody(): Piece[] {
  const arm = (x: number, wide: number, colour: number): Piece => [box(wide, 0.15, 2.06, 0, 0, 0).rotateX(0.408).translate(x, 1.35, -1.825), colour, MAT.PAINTED_METAL];
  return [
    hull([[-0.62, 0.8], [-0.62, 1.06], [-2.2, 1.06], [-2.42, 0.94], [-2.42, 0.8]], TOW_BLUE, MAT.PAINTED_METAL),
    bothSides(-2.38, -0.66, 0.83, 0.92, HAZARD, MAT.PAINTED_METAL),
    [box(1.5, 0.06, 0.07, 0, 1.92, -0.68), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.86, 0.07, -0.72, 1.48, -0.68), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.86, 0.07, 0.72, 1.48, -0.68), STEEL, MAT.PAINTED_METAL],
    arm(-0.2, 0.1, HAZARD),
    arm(0.2, 0.1, HAZARD),
    [box(0.07, 0.62, 0.07, -0.34, 1.32, -2.05), STEEL, MAT.PAINTED_METAL],
    [box(0.07, 0.62, 0.07, 0.34, 1.32, -2.05), STEEL, MAT.PAINTED_METAL],
    [box(0.75, 0.07, 0.07, 0, 1.6, -2.05), STEEL, MAT.PAINTED_METAL],
    [cyl(0.14, 0.14, -0.3, 0.3, 12).rotateZ(Math.PI / 2).translate(0, 1.22, -1.1), HOPPER, MAT.RUBBER],
    [cyl(0.09, 0.09, -0.26, 0.26, 12).rotateZ(Math.PI / 2).translate(0, 1.75, -2.75), STEEL, MAT.PAINTED_METAL],
    [box(0.03, 0.3, 0.03, 0, 1.55, -2.79), HOPPER, MAT.PAINTED_METAL],
    [new THREE.TorusGeometry(0.07, 0.022, 6, 10, 1.5 * Math.PI).rotateY(Math.PI / 2).translate(0, 1.34, -2.79), HAZARD, MAT.PAINTED_METAL],
    [box(1.1, 0.12, 0.27, 0, 0.62, -2.38), HAZARD, MAT.PAINTED_METAL],
    [cyl(0.07, 0.08, 1.95, 2.01, 10).translate(-0.4, 0, -0.68), HOPPER, MAT.RUBBER],
    [cyl(0.07, 0.08, 1.95, 2.01, 10).translate(0.4, 0, -0.68), HOPPER, MAT.RUBBER],
  ];
}

/** The name on the doors of the tow truck and of the street sweeper: a plate this big (m), this far out from the car's middle, before the door's curve. */
const NAME_PLATE = { wide: 0.78, high: 0.26, out: 0.775, y: 0.8, z: 0.1 } as const;

function namePlate(ground: string, name: string, trade: string): THREE.MeshStandardMaterial {
  const map = canvasTexture(384, 128, (ctx) => {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, 384, 128);
    ctx.fillStyle = CANVAS_WHITE;
    ctx.textAlign = "center";
    ctx.font = "bold 52px sans-serif";
    ctx.fillText(name, 192, 54, 360);
    ctx.font = "bold 34px sans-serif";
    ctx.fillText(trade, 192, 104, 360);
  });
  return tagMaterial(new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
}

/** The tow truck's two lamps on its rack: left and right in turn, this many times a second. */
const FLASHES_PER_S = 1.6;

/** The auto body garage's roller door, one leaf that goes up into the wall over it. */
export class RollerDoor {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

  constructor() {
    const { width, height } = GARAGE_DOOR;
    const slats = Math.round(height / SLAT_TALL);
    const pieces: Piece[] = [[box(width, height, 0.03, 0, -height / 2, 0), DOOR_STEEL, MAT.PAINTED_METAL]];
    for (let slat = 0; slat < slats; slat++) pieces.push([box(width, 0.1, 0.06, 0, -((slat + 0.5) * height) / slats, 0), slat === slats - 1 ? HOPPER : DOOR_STEEL, MAT.PAINTED_METAL]);
    this.mesh = new THREE.Mesh(painted(pieces), tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }), MAT.PAINTED_METAL));
    this.mesh.name = "garage-roller";
    this.mesh.position.set(GARAGE_DOOR.x, height, GARAGE_DOOR.z + DOOR_IN);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  /** `open` from 0, down, to 1: the leaf rolled up to a last hand's width. */
  update(open: number): void {
    this.mesh.scale.y = 1 - 0.95 * open;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

type Shelled = Pick<DeformableCar, "group" | "crashed" | "deform">;

/** The bodies that make a pickup the bus, another the rubbish truck, the street sweeper or the tow truck, by their place in `ServiceCars.carOf`: a mesh each, hung on the car it is now, bent with the bed's cage once the car is crashed. */
export class ServiceShells {
  /** The bodies on no car wait here, hidden. In the scene from the start, so its warm-up builds their shaders: WebGPU built them in the frame of the first bus, 160 ms. */
  readonly waiting = new THREE.Group();
  private readonly material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
  private readonly shells: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  private readonly rests: readonly Float32Array[];
  private readonly bent: boolean[] = [];
  private readonly lampGlow = tagMaterial(new THREE.MeshStandardMaterial({ color: BEACON, emissive: BEACON, emissiveIntensity: 2 }), MAT.PLASTIC);
  private readonly lamps: readonly THREE.Mesh[];
  private readonly beacon: THREE.Mesh;
  /** The left doors'; none where there is no page to draw a name on. */
  private readonly plates: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>[] = [];

  constructor() {
    this.shells = [busBody(), truckBody(), sweeperBody(), towBody()].map((pieces, service) => {
      const shell = new THREE.Mesh(painted(pieces), this.material);
      shell.name = SHELL_NAMES[service]!;
      shell.castShadow = true;
      shell.receiveShadow = true;
      this.bent.push(false);
      this.wait(shell);
      return shell;
    });
    this.rests = this.shells.map(({ geometry }) => Float32Array.from(geometry.getAttribute("position").array));
    const lamp = cyl(0.065, 0.075, 2.01, 2.13, 10);
    this.lamps = [-0.4, 0.4].map((x) => {
      const mesh = new THREE.Mesh(lamp, this.lampGlow);
      mesh.position.set(x, 0, -0.68);
      this.shells[TOW_SHELL]!.add(mesh);
      return mesh;
    });
    this.beacon = new THREE.Mesh(lamp, this.lampGlow);
    this.beacon.position.set(0, 0.18, -0.86);
    this.shells[SWEEPER_SHELL]!.add(this.beacon);
    if (typeof document === "undefined") return;
    this.nameOn(TOW_SHELL, namePlate("#1f4f8f", "MOORE", "AUTO BODY · TOWING"));
    this.nameOn(SWEEPER_SHELL, namePlate("#2b2f33", "CITY STREETS", "SWEEPER · KEEP BACK"));
  }

  private nameOn(service: number, material: THREE.MeshStandardMaterial): void {
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(NAME_PLATE.wide, NAME_PLATE.high), material);
    this.plates.push(plate);
    for (const side of [-1, 1]) {
      const name = side < 0 ? plate : plate.clone();
      name.rotation.y = (side * Math.PI) / 2;
      name.position.set(side * NAME_PLATE.out, NAME_PLATE.y, NAME_PLATE.z);
      this.shells[service]!.add(name);
    }
  }

  /** Once a frame: each body on its car (`carOf`, by service), or on none; `seconds` on any clock flash the tow truck's lamps and the sweeper's beacon. */
  update(cars: readonly Shelled[], carOf: Int32Array, seconds = 0): void {
    const lit = Math.floor(seconds * FLASHES_PER_S * 2) % 2;
    for (let lamp = 0; lamp < this.lamps.length; lamp++) this.lamps[lamp]!.visible = lamp === lit;
    this.beacon.visible = lit === 0;
    for (let service = 0; service < this.shells.length; service++) {
      const shell = this.shells[service]!;
      const car = cars[carOf[service]!];
      if (car === undefined) {
        if (shell.parent !== this.waiting) this.wait(shell);
        continue;
      }
      if (shell.parent !== car.group) {
        car.group.add(shell);
        shell.visible = true;
      }
      if (car.crashed) {
        car.deform.skinPanel(shell.geometry, this.rests[service]!, "boot", ORIGIN, 0, undefined, true, true);
        this.bent[service] = true;
      } else if (this.bent[service]) this.straighten(service);
    }
  }

  private wait(shell: THREE.Mesh): void {
    shell.visible = false;
    this.waiting.add(shell);
  }

  private straighten(service: number): void {
    const { geometry } = this.shells[service]!;
    const position = geometry.getAttribute("position");
    (position.array as Float32Array).set(this.rests[service]!);
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    this.bent[service] = false;
  }

  dispose(): void {
    for (const shell of this.shells) {
      shell.removeFromParent();
      shell.geometry.dispose();
    }
    this.lamps[0]!.geometry.dispose();
    this.lampGlow.dispose();
    for (const { geometry, material } of this.plates) {
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    }
    this.material.dispose();
  }
}
