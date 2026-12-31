import * as THREE from "three";
import { clamp01 } from "../../kernel/scalar.ts";
import { danceFloorOf } from "../../world/openworld/interior-aisle.ts";
import type { InteriorPlan } from "../../world/openworld/interior-kinds.ts";
import { AMBER, CYAN, MAGENTA, VIOLET } from "../../world/openworld/interior-night-layouts.ts";
import type { Place } from "../../world/openworld/walk-graph.ts";

/** What the club's lights go by. */
export type ClubShow = {
  /** How loud the music's bass is now (0 to 1), eased so it never jumps; under 0 while none is heard. Asked once a frame while the club is drawn. */
  swell(dt: number): number;
  /** Whoever watches asked for less motion: nothing moves or swells. */
  still: boolean;
  /** The full rig; a phone gets half the beams and lasers and no haze. */
  full: boolean;
};

const GREEN = 0x3cff8a;

/** The moving heads hang under the ceiling (m over the floor) round the middle of the dance floor: toward the street and across (m), and their colour. */
const HEAD_HEIGHT = 3.35;
const HEADS = [
  { toStreet: -1.7, across: -1.7, colour: VIOLET },
  { toStreet: 1.7, across: 1.7, colour: CYAN },
  { toStreet: 1.7, across: -1.7, colour: MAGENTA },
  { toStreet: -1.7, across: 1.7, colour: AMBER },
  { toStreet: 1.9, across: 0, colour: VIOLET },
  { toStreet: -1.9, across: 0, colour: CYAN },
] as const;
const BEAM = { length: 4.2, width: 1.25, bright: 0.2 } as const;
/** How far (rad) a beam leans at most, and how fast it swings each way (rad/s): once round in a dozen seconds or so. */
const LEAN = 0.5;
const SWING = [0.53, 0.41] as const;

/** Two fans of lasers over the decks, over everybody's head: how far apart (m across), how high (m), their rays, the angle (rad) between two, and how far down they lean. */
const FAN = { apart: 1.5, height: 3.05, rays: 6, spread: 0.13, down: 0.035 } as const;
const LASER = { length: 10, width: 0.044, bright: 0.75 } as const;
/** The fans turn by this (rad) to each side, and open and close by this share, this fast (rad/s). */
const FAN_TURN = 0.3;
const FAN_BREATH = 0.35;
const FAN_PACE = [0.37, 0.61] as const;

/** Haze: soft balls of lit air, how many, how wide (m), how bright, and between which heights (m) and how far from the floor's middle they drift. */
const PUFFS = 9;
const PUFF = { size: 3.4, bright: 0.07, low: 0.7, high: 2.6, reach: 2.6, pace: 0.11 } as const;

/** What of the light stays between two swells, and how long (s) the show takes to come up or go. */
const REST = 0.7;
const COMES_UP = 1.2;
/** Nearer to the eye than this (m) light in the air fades away: nobody walks into a wall of it. */
const CLEAR_OF_EYE = 1.1;
const TEXELS = 64;
/** Shorter than this (m) a direction is none. */
const NO_WAY = 1e-4;
/** A beam's quad is this narrow at its head, as a share of its far end. */
const HEAD_SHARE = 0.12;
const BEAM_ROWS = 6;

/** A white picture of `TEXELS` squared whose alpha-free brightness is `shade(across, along)`, both 0 to 1. */
function glowTexture(shade: (across: number, along: number) => number): THREE.DataTexture {
  const data = new Uint8Array(TEXELS * TEXELS * 4);
  for (let row = 0; row < TEXELS; row++) {
    for (let column = 0; column < TEXELS; column++) {
      const bright = Math.round(255 * clamp01(shade((column + 0.5) / TEXELS, (row + 0.5) / TEXELS)));
      data.set([bright, bright, bright, 255], (row * TEXELS + column) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, TEXELS, TEXELS, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Soft from edge to edge, bright at the head and dying away along it. */
const beamShade = (across: number, along: number): number => Math.sin(Math.PI * across) ** 2 * (1 - along) ** 1.2 * Math.min(1, along * 30);
/** A ball, soft to nothing at its rim. */
const puffShade = (across: number, along: number): number => (1 - Math.min(1, 4 * ((across - 0.5) ** 2 + (along - 0.5) ** 2))) ** 2;

/** A strip from (0, 0) one metre up +y, one metre wide at its end and `HEAD_SHARE` of it at its head. */
function beamGeometry(): THREE.BufferGeometry {
  const strip = new THREE.PlaneGeometry(1, 1, 1, BEAM_ROWS).translate(0, 0.5, 0);
  const position = strip.getAttribute("position");
  for (let at = 0; at < position.count; at++) position.setX(at, position.getX(at) * (HEAD_SHARE + (1 - HEAD_SHARE) * position.getY(at)));
  return strip;
}

function lightMaterial(map: THREE.Texture): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
}

/** One light in the air: where it starts, where it points, its size and its colour at full. */
type Ray = { x: number; y: number; z: number; length: number; width: number; bright: number; colour: THREE.Color };

const _toEye = new THREE.Vector3();
const _along = new THREE.Vector3();
const _side = new THREE.Vector3();
const _face = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _tint = new THREE.Color();

/** The lights in the air of the club: moving beams, two fans of lasers and haze, in two draws, all light and no lamp. Hidden, they cost nothing. */
export class ClubLights {
  readonly group = new THREE.Group();
  private readonly show: ClubShow;
  private readonly rays: Ray[] = [];
  private readonly heads: number;
  private readonly fanRays: number;
  private readonly beams: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly haze: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
  /** The dance floor's middle, in the plan's own frame: x toward the street, z across. */
  private readonly floor = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private seconds = 0;
  /** From 0 (nobody plays) to 1. */
  private up = 0;
  private swell = 0;

  constructor(place: Place, plan: InteriorPlan, show: ClubShow) {
    this.show = show;
    const middle = danceFloorOf(plan)!;
    const decks = plan.furnishings.find((piece) => piece.kind === "djBooth")!;
    this.floor.set(plan.depth / 2 - middle.deep, plan.floors[middle.level]!, middle.across);
    this.heads = show.full ? HEADS.length : HEADS.length / 2;
    this.fanRays = show.full ? FAN.rays : FAN.rays / 2;
    for (const { toStreet, across, colour } of HEADS.slice(0, this.heads)) this.rays.push({ x: this.floor.x + toStreet, y: this.floor.y + HEAD_HEIGHT, z: this.floor.z + across, ...BEAM, colour: new THREE.Color(colour) });
    for (const side of [-1, 1]) {
      const from = { x: plan.depth / 2 - decks.deep, y: this.floor.y + FAN.height, z: decks.across + side * FAN.apart };
      for (let ray = 0; ray < this.fanRays; ray++) this.rays.push({ ...from, ...LASER, colour: new THREE.Color(side < 0 ? GREEN : CYAN) });
    }
    this.beams = this.standing(new THREE.InstancedMesh(beamGeometry(), lightMaterial(glowTexture(beamShade)), this.rays.length), "club-beams");
    this.haze = show.full ? this.standing(new THREE.InstancedMesh(new THREE.PlaneGeometry(PUFF.size, PUFF.size), lightMaterial(glowTexture(puffShade)), PUFFS), "club-haze") : null;
    this.group.position.set(place.x, 0, place.z);
    this.group.rotation.y = place.yaw;
    this.group.updateMatrixWorld(true);
    this.group.visible = false;
  }

  /** Once a frame while the club is drawn: the eye in the world, and whether somebody plays. */
  update(eyeX: number, eyeY: number, eyeZ: number, dt: number, isPlayed: boolean): void {
    const { show } = this;
    this.group.visible = true;
    this.up = isPlayed ? Math.min(1, this.up + dt / COMES_UP) : Math.max(0, this.up - dt / COMES_UP);
    this.beams.visible = this.up > 0;
    if (this.haze !== null) this.haze.visible = this.up > 0;
    if (this.up === 0) return;
    if (!show.still) this.seconds += dt;
    const swell = show.still ? 0 : show.swell(dt);
    this.swell = REST + (1 - REST) * (swell < 0 ? 0.5 : swell);
    this.group.worldToLocal(this.eye.set(eyeX, eyeY, eyeZ));
    for (let at = 0; at < this.rays.length; at++) this.point(at);
    this.beams.instanceMatrix.needsUpdate = true;
    this.beams.instanceColor!.needsUpdate = true;
    if (this.haze !== null) this.drift(this.haze);
  }

  /** The club is not drawn: neither are they, and they come up anew. */
  hide(): void {
    this.group.visible = false;
    this.up = 0;
  }

  dispose(): void {
    for (const mesh of this.haze === null ? [this.beams] : [this.beams, this.haze]) {
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }

  private standing(mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>, name: string): typeof mesh {
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let at = 0; at < mesh.count; at++) mesh.setColorAt(at, _tint.setScalar(0));
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = new THREE.Sphere(this.floor.clone().setY(this.floor.y + HEAD_HEIGHT / 2), LASER.length);
    this.group.add(mesh);
    return mesh;
  }

  /** Light `at` of the rays where it points now, its flat side to the eye, and how bright. */
  private point(at: number): void {
    const ray = this.rays[at]!;
    if (at < this.heads) this.aimHead(at);
    else this.aimLaser(at - this.heads);
    _toEye.set(this.eye.x - ray.x, this.eye.y - ray.y, this.eye.z - ray.z);
    _side.crossVectors(_along, _toEye);
    const span = _side.length();
    // How far the eye is from the ray, and past which point of it.
    const reach = Math.min(ray.length, Math.max(0, _toEye.dot(_along)));
    const near = Math.sqrt(Math.max(0, _toEye.lengthSq() - 2 * reach * _toEye.dot(_along) + reach * reach));
    if (span > NO_WAY) _side.divideScalar(span);
    else _side.set(0, 0, 1);
    _face.crossVectors(_side, _along);
    _matrix.makeBasis(_side.multiplyScalar(ray.width), _along.multiplyScalar(ray.length), _face).setPosition(ray.x, ray.y, ray.z);
    this.beams.setMatrixAt(at, _matrix);
    this.beams.setColorAt(at, _tint.copy(ray.colour).multiplyScalar(ray.bright * this.up * this.swell * clamp01(near / CLEAR_OF_EYE)));
  }

  /** Where moving head `head` points: down, leaning round in a slow loop of its own. */
  private aimHead(head: number): void {
    const lean = LEAN * Math.sin(this.seconds * SWING[0] + head * 2.1);
    const roll = LEAN * Math.cos(this.seconds * SWING[1] + head * 1.3);
    _along.set(Math.sin(lean), -Math.cos(lean) * Math.cos(roll), Math.sin(roll)).normalize();
  }

  /** Where laser `ray` of the two fans points: toward the street over the heads, the fans turning against each other and breathing. */
  private aimLaser(ray: number): void {
    const isRight = ray >= this.fanRays;
    const inFan = (ray % this.fanRays) - (this.fanRays - 1) / 2;
    const spread = (FAN.spread * FAN.rays) / this.fanRays;
    const breath = 1 - FAN_BREATH * (0.5 + 0.5 * Math.sin(this.seconds * FAN_PACE[1]));
    const turn = (isRight ? -1 : 1) * (FAN_TURN * Math.sin(this.seconds * FAN_PACE[0]) + 0.1) + inFan * spread * breath;
    _along.set(Math.cos(turn), -FAN.down, Math.sin(turn)).normalize();
  }

  /** The haze wanders round the floor, each ball its own way, flat to the eye. */
  private drift(haze: THREE.InstancedMesh): void {
    for (let puff = 0; puff < PUFFS; puff++) {
      const round = this.seconds * PUFF.pace + puff * 2.4;
      const x = this.floor.x + PUFF.reach * Math.cos(round) * (0.4 + (0.6 * ((puff * 5) % PUFFS)) / PUFFS);
      const z = this.floor.z + PUFF.reach * Math.sin(round * 0.8 + puff);
      const y = this.floor.y + PUFF.low + (PUFF.high - PUFF.low) * (0.5 + 0.5 * Math.sin(round * 0.7 + puff * 1.7));
      _face.set(this.eye.x - x, this.eye.y - y, this.eye.z - z);
      const away = _face.length();
      if (away > NO_WAY) _face.divideScalar(away);
      else _face.set(0, 0, 1);
      _side.set(_face.z, 0, -_face.x);
      const level = _side.length();
      if (level > NO_WAY) _side.divideScalar(level);
      else _side.set(1, 0, 0);
      _along.crossVectors(_face, _side);
      haze.setMatrixAt(puff, _matrix.makeBasis(_side, _along, _face).setPosition(x, y, z));
      haze.setColorAt(puff, _tint.copy(this.rays[puff % this.heads]!.colour).multiplyScalar(PUFF.bright * this.up * this.swell * clamp01((away - 0.4) / PUFF.size)));
    }
    haze.instanceMatrix.needsUpdate = true;
    haze.instanceColor!.needsUpdate = true;
  }
}
