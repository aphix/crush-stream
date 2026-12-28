import * as THREE from "three";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { MAT, type MaterialId } from "../kernel/material-ids.ts";
import { tagMaterial } from "../vehicle/material-class.ts";
import type { DeformableCar } from "../vehicle/car.ts";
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
const ORIGIN = new THREE.Vector3();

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

/** A small rubbish truck: a ribbed compactor over the bed, its hopper open at the back, a beacon over the cab. */
function truckBody(): Piece[] {
  const ribs = [-0.86, -1.2, -1.54, -1.88].map((z) => bothSides(z - 0.03, z + 0.03, 0.82, 2.12, TRUCK_RIB, MAT.PAINTED_METAL));
  return [
    hull([[-0.62, 0.8], [-0.62, 1.95], [-0.78, 2.15], [-2, 2.15], [-2.45, 1.75], [-2.62, 1.02], [-2.38, 0.6], [-2.16, 0.6], [-2.16, 0.8]], TRUCK_GREEN, MAT.PAINTED_METAL),
    ...ribs,
    [box(1.5, 0.6, 0.04, 0, 0, 0).rotateX(0.22).translate(0, 1.4, -2.53), HOPPER, MAT.RUBBER],
    [box(1.76, 0.09, 0.05, 0, 0, 0).rotateX(0.22).translate(0, 1.05, -2.62), HAZARD, MAT.PAINTED_METAL],
    [cyl(0.06, 0.07, 2.15, 2.28, 10).translate(0, 0, -0.86), BEACON, MAT.PLASTIC],
  ];
}

type Shelled = Pick<DeformableCar, "group" | "crashed" | "deform">;

/** The bodies that make a pickup the bus and another the rubbish truck, by `SERVICE`: a mesh each, hung on the car it is now, bent with the bed's cage once the car is crashed. */
export class ServiceShells {
  /** The bodies on no car wait here, hidden. In the scene from the start, so its warm-up builds their shaders: WebGPU built them in the frame of the first bus, 160 ms. */
  readonly waiting = new THREE.Group();
  private readonly material = tagMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 }), MAT.PAINTED_METAL);
  private readonly shells: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  private readonly rests: readonly Float32Array[];
  private readonly bent: boolean[] = [];

  constructor() {
    this.shells = [busBody(), truckBody()].map((pieces, service) => {
      const shell = new THREE.Mesh(painted(pieces), this.material);
      shell.name = service === SERVICE.bus ? "service-bus" : "service-truck";
      shell.castShadow = true;
      shell.receiveShadow = true;
      this.bent.push(false);
      this.wait(shell);
      return shell;
    });
    this.rests = this.shells.map(({ geometry }) => Float32Array.from(geometry.getAttribute("position").array));
  }

  /** Once a frame: each body on its car (`carOf`, by service), or on none. */
  update(cars: readonly Shelled[], carOf: Int32Array): void {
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
    this.material.dispose();
  }
}
