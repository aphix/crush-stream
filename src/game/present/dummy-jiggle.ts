import * as THREE from "three";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { GRAVITY } from "../kernel/constants.ts";
import { store3f } from "../kernel/store.ts";
import { BUST } from "./dummy-fit.ts";
import { lockShare } from "./dummy-hair.ts";
import { PARTS } from "./ragdoll-body.ts";
import { BUILD, FLAGS_AT, HEAD, LEFT_ARM, LEFT_LEG, ORBS_AT, PERSON_AT, ROLE, ROW_TEXELS, SITE, SITES, smooth, SUITED } from "./dummy-rig.ts";

/**
 * What of a person trails the body: her bust (two orbs), long hair, a jacket's skirt, the belly and seat of the heavy. Each is one cosmetic particle a slot on a damped spring from where
 * the torso carries it; a vertex moves by its share (`swayWeights`) of its particle's lag, in the shaders and in `DummyMesh.posed`.
 */

/** A spring's undamped rate (Hz) and damping ratio. */
type Spring = { readonly hz: number; readonly damping: number };
/** A bust swings about as often as a walk steps (1.3 to 1.9 a second), so every stride carries it on, and comes to rest after one clear swing back; a belly is firmer. Hair and cloth hang. */
const BOUNCE: Spring = { hz: 1.8, damping: 0.34 };
const FLESH: Spring = { hz: 4, damping: 0.5 };
const HANGING: Spring = { hz: 1.4, damping: 0.32 };
const SPRINGS = [BOUNCE, FLESH, HANGING] as const;

/** Where a particle rides the torso (m, rest), its spring, the most it moves a vertex (m), the lag nothing shows of (m: a calm walk's), the air's pull (1/m), the shares of a lag shown up, down and ahead, and how much farther than its reach a strand that wholly turns over goes (0: it cannot). */
type Site = { readonly at: readonly [number, number, number]; readonly spring: number; readonly reach: number; readonly dead: number; readonly drag: number; readonly up: number; readonly down: number; readonly ahead: number; readonly over: number };
/** Flesh hangs from above, and slides over the body more than it stands out of it, so what is under the skin keeps its volume. Cloth and hair do not stretch. */
const SOFT = { drag: 0, up: 0.5, down: 1, ahead: 0.25, over: 0 } as const;
const LOOSE = { spring: SPRINGS.indexOf(HANGING), up: 1, down: 0.15, ahead: 1 } as const;
const ORB = { ...SOFT, up: 0.55, ahead: 0.55, spring: SPRINGS.indexOf(BOUNCE), reach: 0.05, dead: 0.001 } as const;
const ORB_Z = (BUST.wall + BUST.tip) / 2;
/** A jacket is buttoned: its skirt goes ahead and back by this share, so it stays on who leans into a run. */
const BUTTONED = 0.75;
/** In `SITE`'s order. */
const SITE_TABLE: readonly Site[] = [
  { ...ORB, at: [-BUST.x, BUST.y, ORB_Z] },
  { ...ORB, at: [BUST.x, BUST.y, ORB_Z] },
  { ...LOOSE, at: [0, 1.45, -0.08], reach: 0.15, dead: 0.006, drag: 0.2, over: 3.2 },
  { ...LOOSE, at: [0, 0.8, -0.05], ahead: BUTTONED, reach: 0.085, dead: 0.008, drag: 0.15, over: 0.4 },
  { ...SOFT, at: [0, 0.98, 0], spring: SPRINGS.indexOf(FLESH), reach: 0.035, dead: 0.006 },
];

/** A particle is held within this many of its reaches, or it would hang at the end of its reach for a second after a crash. */
const HELD_REACHES = 3;
/** This near (m) where it comes to rest and this slow (m/s) a particle is at rest there: a settled slot uploads nothing. */
const REST_LAG = 1e-4;
const REST_SPEED = 1e-3;
/** The torso's speed is averaged over this long (s): poses come in uneven steps, and the springs answer its changes. */
const SPEED_SMOOTH = 0.04;
/** An anchor faster than this (m/s) was put somewhere else: its particle starts anew there. */
const PUT_ELSEWHERE = 150;
/** Her breasts lie against each other: however hard she is shaken they come no nearer than this (m) to where they stand. */
const PRESSED = 0.004;
/** A torso that turns this fast (rad/s, averaged over `SPIN_SMOOTH` s) begins to pull its flesh taut, and has at the second: it then shows this much less of its lag. */
const SPIN_FROM = 6;
const SPIN_FULL = 14;
const TAUT = 0.6;
const SPIN_SMOOTH = 0.08;
/** Somebody lies whose torso's own up is no steeper than the first (its world height), and does not at all past the second. */
const LIES = [0.35, 0.7] as const;
/** The ground is this far (m) under the middle of a head that lies on it, whichever way it is turned. */
const HEAD_LIES = PARTS[HEAD]!.h[2];
/** A head's ground sinks away by this (m) as whoever it is gets up: past all hair. For who stands there is none (`NO_GROUND`, a height). */
const GROUND_SINKS = 1;
const NO_GROUND = -1000;
/** The float of a slot's row that holds the height (m, world) of the ground its hair lies on: the hair's lag's fourth. */
const GROUND_LANE = (ORBS_AT + SITE.HAIR) * 4 + 3;
/** The float of a slot's row that holds how far whoever it is lies (0 to 1): the skirt's lag's fourth. */
const LYING_LANE = (ORBS_AT + SITE.HEM) * 4 + 3;
/** The share of the belly's lag an adult of the usual weight shows, against a heavy one's all. */
const SLIM_SHARE = 0.12;
/** All of it shows this near the eye (m, through a lens of `USUAL_LENS`) and nothing past the second: the full bodies end there. */
const SHOWN_WITHIN = [7, 11.5] as const;
/** The tangent of half the driving camera's field of view (50 degrees): a longer lens brings people nearer. */
const USUAL_LENS = Math.tan((25 * Math.PI) / 180);
/** The wind comes and goes by this share, by two slow waves (rad/s) that never meet. */
const GUST = { swell: 0.45, fast: 1.9, slow: 0.63 } as const;

/** The frame every figure is drawn in (`figureFrame`): the share of wall time they live at, its length (s, wall), its number, the eye, its lens against the usual, the wind (m/s), and whether anything sways on this machine. `walk`: `scale`, but 0 while the game is paused (hair settles and eyes blink on, in the garage too): the crowd walks and treads the snow by it. */
export const FIGURE_TIME = { scale: 1, walk: 1, dt: 0, frame: 0, seconds: 0, eye: new THREE.Vector3(), lens: 1, wind: new THREE.Vector2(), sways: true };

/** A new frame, `wallDt` s long, seen by `camera`: every figure's flesh, hair and eyes, bystanders' and guards' too, go as slowly (`scale`, `presentedRate`) as the bodies do. */
export function figureFrame(wallDt: number, scale: number, camera: THREE.PerspectiveCamera): void {
  FIGURE_TIME.scale = scale;
  FIGURE_TIME.dt = wallDt;
  FIGURE_TIME.frame++;
  FIGURE_TIME.seconds += wallDt * scale;
  FIGURE_TIME.eye.setFromMatrixPosition(camera.matrixWorld);
  FIGURE_TIME.lens = Math.tan((camera.fov * Math.PI) / 360) / USUAL_LENS;
}

/** The share of wall time figures live at: the eased slow-mo and warp, which is smooth, or a reel clip's own step against the wall frame (never the sim's per-frame step, which is 0 on frames it does not advance). */
export function presentedRate(reelDt: number | null, wallDt: number, timeScale: number, timeWarp: number): number {
  return reelDt === null ? timeScale * timeWarp : wallDt > 0 ? reelDt / wallDt : 1;
}

/** The share of its sway a figure standing at float `at` of `rows` shows: none on a machine that has none, or far off. */
export function swayShown(rows: Float32Array, at: number): number {
  if (!FIGURE_TIME.sways) return 0;
  const { eye, lens } = FIGURE_TIME;
  _anchor.set(rows[at]!, rows[at + 1]!, rows[at + 2]!);
  return smooth(SHOWN_WITHIN[1], SHOWN_WITHIN[0], _anchor.distanceTo(eye) * lens);
}

const _q = new THREE.Quaternion();
const _back = new THREE.Quaternion();
const _anchor = new THREE.Vector3();
const _speed = new THREE.Vector3();
const _calm = new THREE.Vector3();
const _air = new THREE.Vector3();
const _rest = new THREE.Vector3();
const _off = new THREE.Vector3();
const _swing = new THREE.Vector3();
const _lag = new THREE.Vector3();
const _turn = new THREE.Quaternion();
/** The torso's own up in the world. */
const _up = new THREE.Vector3();
const _head = new THREE.Vector3();
/** What each site of the slot being stepped shows. */
const _shown = Array.from({ length: SITES }, () => new THREE.Vector3());

/** A slot's particles are placed where they rest at its first step and learn the body's speed at its second: nobody comes into view with a jerk, or with hair that has yet to fall. */
const START = { unplaced: 0, placed: 1, moving: 2 } as const;
/** The four factors of a spring's exact motion over a step: lag from lag, lag from swing, swing from lag, swing from swing. */
const FACTORS = 4;

export class SoftSprings {
  /** Per slot and site (3 floats each, world): how far the particle is off its anchor, how fast it moves against it, the anchor and the anchor's averaged speed. */
  private readonly lags: Float32Array;
  private readonly swings: Float32Array;
  private readonly anchors: Float32Array;
  private readonly calms: Float32Array;
  private readonly started: Uint8Array;
  /** Per slot: the torso's last turn (a quaternion) and how fast it turns (rad/s, averaged). */
  private readonly turns: Float32Array;
  private readonly spins: Float32Array;
  /** Per slot and site: the share of its lag whoever is in the slot shows; 0: no such part. */
  private readonly gains: Float32Array;
  private readonly factors = new Float64Array(SPRINGS.length * FACTORS);
  private dt = 0;
  private calming = 0;
  private spinning = 0;

  constructor(slots: number) {
    this.lags = new Float32Array(slots * SITES * 3);
    this.swings = new Float32Array(slots * SITES * 3);
    this.anchors = new Float32Array(slots * SITES * 3);
    this.calms = new Float32Array(slots * SITES * 3);
    this.started = new Uint8Array(slots);
    this.turns = new Float32Array(slots * 4);
    this.spins = new Float32Array(slots);
    this.gains = new Float32Array(slots * SITES);
  }

  /** Slot `s` is whoever its row in `rows` was just dressed as. Nobody under age has flesh that moves; hair and clothes do on everybody. */
  dress(rows: Float32Array, s: number): void {
    const row = s * ROW_TEXELS * 4;
    const flags = rows[row + FLAGS_AT * 4]!;
    const woman = (flags & BUILD.WOMAN) !== 0;
    const heavy = (flags & BUILD.PORTLY) !== 0 ? 1 : smooth(0.5, 1, rows[row + PERSON_AT * 4]!);
    const adult = rows[row + PERSON_AT * 4 + 2]! >= ADULT_AGE;
    const at = s * SITES;
    this.gains[at + SITE.LEFT_BUST] = Number(woman && adult);
    this.gains[at + SITE.RIGHT_BUST] = Number(woman && adult);
    this.gains[at + SITE.HAIR] = Number((flags & (BUILD.WOMAN | BUILD.GIRL)) !== 0);
    this.gains[at + SITE.HEM] = Number((flags & SUITED) !== 0 && !woman);
    this.gains[at + SITE.BELLY] = adult ? SLIM_SHARE + (1 - SLIM_SHARE) * heavy : 0;
    rows[row + GROUND_LANE] = NO_GROUND;
    rows[row + LYING_LANE] = 0;
  }

  /** Slot `s` rides its body rigidly until its next step (hidden, dressed anew, far off): whether it did not already. */
  settle(rows: Float32Array, s: number): boolean {
    if (this.started[s] === START.unplaced) return false;
    this.started[s] = START.unplaced;
    for (let site = 0; site < SITES; site++) {
      const at = (s * ROW_TEXELS + ORBS_AT + site) * 4;
      rows.fill(0, at, at + 3);
    }
    rows[s * ROW_TEXELS * 4 + GROUND_LANE] = NO_GROUND;
    rows[s * ROW_TEXELS * 4 + LYING_LANE] = 0;
    return true;
  }

  /** The next steps are `dt` (over 0) s long: each spring's exact motion over that time, so it swings alike at every frame rate. */
  begin(dt: number): void {
    if (dt === this.dt) return;
    this.dt = dt;
    this.calming = 1 - Math.exp(-dt / SPEED_SMOOTH);
    this.spinning = 1 - Math.exp(-dt / SPIN_SMOOTH);
    for (let k = 0; k < SPRINGS.length; k++) {
      const omega = 2 * Math.PI * SPRINGS[k]!.hz;
      const decay = SPRINGS[k]!.damping * omega;
      const turn = Math.sqrt(omega * omega - decay * decay);
      const left = Math.exp(-decay * dt);
      const sin = (left * Math.sin(turn * dt)) / turn;
      const cos = left * Math.cos(turn * dt);
      this.factors[k * FACTORS] = cos + decay * sin;
      this.factors[k * FACTORS + 1] = sin;
      this.factors[k * FACTORS + 2] = -omega * omega * sin;
      this.factors[k * FACTORS + 3] = cos - decay * sin;
    }
  }

  /** Whether slot `s` has yet to be placed: its next step needs no time to pass. */
  unplaced(s: number): boolean {
    return this.started[s] === START.unplaced;
  }

  /** Slot `s` stepped (`begin`) against its torso's pose in `rows`, `shown` (0 to 1) of each lag written into its row; `outdoors`: the air pulls at hair and hems. Whether its row changed. */
  step(rows: Float32Array, s: number, shown: number, outdoors: boolean): boolean {
    const torso = s * ROW_TEXELS * 4;
    _q.fromArray(rows, torso + 4);
    _back.copy(_q).conjugate();
    _up.set(0, 1, 0).applyQuaternion(_q);
    const lying = 1 - smooth(LIES[0], LIES[1], Math.abs(_up.y));
    const start = this.started[s]!;
    this.started[s] = Math.min(START.moving, start + 1);
    const loose = 1 - TAUT * smooth(SPIN_FROM, SPIN_FULL, this.spinOf(s, start === START.unplaced));
    for (let site = 0; site < SITES; site++) {
      const gain = this.gains[s * SITES + site]!;
      if (gain === 0) continue;
      const kind = SITE_TABLE[site]!;
      const o = (s * SITES + site) * 3;
      _anchor.set(kind.at[0], kind.at[1], kind.at[2]).applyQuaternion(_q);
      _anchor.x += rows[torso]!;
      _anchor.y += rows[torso + 1]!;
      _anchor.z += rows[torso + 2]!;
      if (start !== START.unplaced) _speed.fromArray(this.anchors, o).sub(_anchor).multiplyScalar(-1 / this.dt);
      store3f(this.anchors, o, _anchor);
      if (start === START.unplaced || _speed.lengthSq() > PUT_ELSEWHERE * PUT_ELSEWHERE) {
        this.started[s] = START.placed;
        this.place(o, kind, outdoors, lying);
      } else {
        if (start === START.placed) store3f(this.calms, o, _speed);
        this.swing(o, kind, outdoors, lying);
      }
      showLag(kind, kind.drag > 0 ? gain * shown : gain * shown * loose);
      _shown[site]!.copy(_lag);
    }
    if (this.gains[s * SITES + SITE.LEFT_BUST]! > 0) pressApart(_shown[SITE.LEFT_BUST]!, _shown[SITE.RIGHT_BUST]!);
    let changed = this.layHead(rows, torso, lying);
    for (let site = 0; site < SITES; site++) {
      if (this.gains[s * SITES + site] === 0) continue;
      const lag = _shown[site]!;
      const at = (s * ROW_TEXELS + ORBS_AT + site) * 4;
      changed ||= rows[at] !== Math.fround(lag.x) || rows[at + 1] !== Math.fround(lag.y) || rows[at + 2] !== Math.fround(lag.z);
      store3f(rows, at, lag);
    }
    return changed;
  }

  /** The ground under the head of whoever is in the row at float `row`, for the hair to lie on: whether it changed. */
  private layHead(rows: Float32Array, row: number, lying: number): boolean {
    let ground = NO_GROUND;
    if (lying > 0) {
      const at = row + 8 * HEAD;
      const [x, y, z] = PARTS[HEAD]!.c;
      ground = Math.fround(_head.set(x, y, z).applyQuaternion(_turn.fromArray(rows, at + 4)).y + rows[at + 1]! - HEAD_LIES - GROUND_SINKS * (1 - lying));
    }
    if (rows[row + GROUND_LANE] === ground) return false;
    rows[row + GROUND_LANE] = ground;
    rows[row + LYING_LANE] = lying;
    return true;
  }

  /** How fast slot `s`'s torso turns (rad/s, averaged), its turn now in `_q`; `first`: it was not seen before. */
  private spinOf(s: number, first: boolean): number {
    const rate = first ? 0 : (2 * Math.acos(Math.min(1, Math.abs(_turn.fromArray(this.turns, s * 4).dot(_q))))) / this.dt;
    this.spins[s] = first ? 0 : this.spins[s]! + (rate - this.spins[s]!) * this.spinning;
    _q.toArray(this.turns, s * 4);
    return this.spins[s]!;
  }

  /** The particle at float `o` put where it hangs still, its body's speed not known yet: its lag (world), into `_lag`. */
  private place(o: number, kind: Site, outdoors: boolean, lying: number): void {
    _calm.set(0, 0, 0);
    restOf(kind, outdoors, lying);
    _lag.copy(_rest);
    store3f(this.lags, o, _lag);
    this.swings.fill(0, o, o + 3);
  }

  /** The particle at float `o` over one step while its anchor moves at `_speed`: its lag (world), into `_lag`. */
  private swing(o: number, kind: Site, outdoors: boolean, lying: number): void {
    const { spring, reach } = kind;
    _calm.fromArray(this.calms, o);
    // `_off` holds what the body's speed changed by: the particle is left behind by as much.
    _off.copy(_calm);
    _calm.lerp(_speed, this.calming);
    if (_calm.distanceToSquared(_speed) < REST_SPEED * REST_SPEED) _calm.copy(_speed);
    _swing.fromArray(this.swings, o).add(_off).sub(_calm);
    store3f(this.calms, o, _calm);
    restOf(kind, outdoors, lying);
    _off.fromArray(this.lags, o).sub(_rest);
    const k = spring * FACTORS;
    _lag.copy(_off).multiplyScalar(this.factors[k]!).addScaledVector(_swing, this.factors[k + 1]!);
    _swing.multiplyScalar(this.factors[k + 3]!).addScaledVector(_off, this.factors[k + 2]!);
    if (_lag.lengthSq() < REST_LAG * REST_LAG && _swing.lengthSq() < REST_SPEED * REST_SPEED) {
      _lag.set(0, 0, 0);
      _swing.set(0, 0, 0);
    }
    _lag.add(_rest);
    const far = _lag.length();
    if (far > HELD_REACHES * reach) {
      const outward = _swing.dot(_lag) / far;
      if (outward > 0) _swing.addScaledVector(_lag, -outward / far);
      _lag.multiplyScalar((HELD_REACHES * reach) / far);
    }
    store3f(this.lags, o, _lag);
    store3f(this.swings, o, _swing);
  }
}

/**
 * Where a `kind` of particle rests on a torso whose own up is `_up` and that moves at `_calm` (world, off its anchor), into `_rest`: held by gravity, less the gravity its shape was made standing under, and by the air's pull.
 * Hair and cloth are no spring along their length: they fall aside as somebody leans or lies, and turn over only as she goes head down. Who lies (`lying`, 0 to 1) is out of the wind.
 */
function restOf({ spring, drag, reach }: Site, outdoors: boolean, lying: number): void {
  _rest.copy(_up).multiplyScalar(drag > 0 ? GRAVITY * Math.abs(_up.y) : GRAVITY);
  _rest.y -= GRAVITY;
  if (outdoors && drag > 0) {
    _air.set(FIGURE_TIME.wind.x, 0, FIGURE_TIME.wind.y).multiplyScalar((1 - lying) * (1 + GUST.swell * Math.sin(GUST.fast * FIGURE_TIME.seconds) * Math.sin(GUST.slow * FIGURE_TIME.seconds)));
    _air.sub(_calm);
    _rest.addScaledVector(_air, drag * _air.length());
  }
  _rest.multiplyScalar(1 / (2 * Math.PI * SPRINGS[spring]!.hz) ** 2).clampLength(0, HELD_REACHES * reach);
}

/** `_lag` (world) made what a vertex of whole share moves by, in the torso's frame (`_back`): nothing within the site's dead band, then eased toward its reach, `share` of it. */
function showLag({ reach, dead, up, down, ahead, over }: Site, share: number): void {
  _lag.applyQuaternion(_back);
  const far = _lag.length();
  const past = far - dead;
  if (past <= 0) {
    _lag.set(0, 0, 0);
    return;
  }
  _lag.y *= _lag.y > 0 ? up : down;
  _lag.z *= ahead;
  _lag.multiplyScalar((share * past) / (far * Math.sqrt(1 + (past / reach) ** 2)));
  if (_lag.y > 0) _lag.y += (over * _lag.y * _lag.y) / reach;
}

/** Her two orbs' lags (torso frame) pushed apart as they close on each other: the nearer, the harder, never past `PRESSED`. */
function pressApart(left: THREE.Vector3, right: THREE.Vector3): void {
  const closing = left.x - right.x;
  if (closing <= 0) return;
  const push = (closing - closing / Math.sqrt(1 + (closing / PRESSED) ** 2)) / 2;
  left.x -= push;
  right.x += push;
}

/** Long hair is still at this height (m, rest) and wholly loose at the second; a jacket's skirt likewise. */
const HAIR_FALLS = [1.7, 1.45] as const;
const HEM_FALLS = [0.97, 0.76] as const;
/** The belly's and the seat's heights (m, rest): where each begins and is whole from below, then above. */
const BELLY = { from: 0.92, whole: 1.02, until: 1.08, gone: 1.15 } as const;
const SEAT = { from: 0.76, whole: 0.86, until: 0.92, gone: 1.02 } as const;
/** Each lies ahead or behind: whole at this cosine off straight ahead or behind, none at the sides. */
const LOBE_FACING = 0.8;

/** How much of the belly or the seat the rest point (x, y, z) is. */
function bellyShare(x: number, y: number, z: number): number {
  const lobe = z > 0 ? BELLY : SEAT;
  return smooth(lobe.from, lobe.whole, y) * (1 - smooth(lobe.until, lobe.gone, y)) * smooth(0, LOBE_FACING, Math.abs(z) / Math.max(1e-6, Math.sqrt(x * x + z * z)));
}

/** The orb's footprint on the chest: full share inside this share of `BUST.r`, none past it: the dome moves as one mass and eases only near its base. */
const FULL_WITHIN = 0.5;
/** The weight eases in over this share of the dome's projection off the chest wall (not peaked at the apex). */
const CHEST_EASE = 0.3;

/** How much of the orb on `side` (-1, 1) the rest point (x, y, z) of her body is. */
function orbShare(side: number, x: number, y: number, z: number): number {
  const across = Math.sqrt((x - side * BUST.x) ** 2 + (y - BUST.y) ** 2);
  return smooth(BUST.wall, BUST.wall + CHEST_EASE * (BUST.tip - BUST.wall), z) * (1 - smooth(FULL_WITHIN * BUST.r, BUST.r, across));
}

/** Whether her bust carries a vertex of colour `role` and `kinds`: her skin and shirt, and her suit's shirt, which rides her cleavage; hair over it does not. */
function onBust(role: number, kinds: number): boolean {
  return role === ROLE.SHIRT || role === ROLE.SKIN || (role === ROLE.COLLAR && (kinds & BUILD.WOMAN) !== 0 && (kinds & SUITED) !== 0);
}

/** What hangs loose of a garment or hair (`Shell.sways`). */
export type Sways = "hair" | "hem";

/** A vertex's two lanes (`KINDS_ATTRIBUTE`'s zw) each name a site and a share of its lag: twice the site past the lane's first, plus the share. */
export const LANE_FIRST = [SITE.LEFT_BUST, SITE.RIGHT_BUST] as const;
const laneOf = (lane: 0 | 1, site: number, share: number): number => (share > 0 ? 2 * (site - LANE_FIRST[lane]) + share : 0);

/**
 * Every vertex's lanes: from the man's and the woman's rest positions (`rests`, x, y, z a vertex: a bust is hers alone), its role and kinds (`kinds`, two a vertex), its bones (`bones`, three a vertex) and
 * what hangs loose (`sways`, by vertex). Arms take none: the skin beside an armpit may ride one.
 */
export function swayWeights(rests: { readonly man: Float32Array; readonly woman: Float32Array }, kinds: readonly number[], bones: readonly number[], sways: ReadonlyMap<number, Sways>): Float32Array {
  const count = kinds.length / 2;
  const lanes = new Float32Array(count * 2);
  const { man, woman } = rests;
  for (let v = 0; v < count; v++) {
    const loose = sways.get(v);
    const [x, y, z] = [man[v * 3]!, man[v * 3 + 1]!, man[v * 3 + 2]!];
    if (loose !== undefined) {
      lanes[v * 2] = loose === "hair" ? laneOf(0, SITE.HAIR, smooth(...HAIR_FALLS, y) * lockShare(x, y, z)) : laneOf(0, SITE.HEM, smooth(...HEM_FALLS, y));
      continue;
    }
    const second = bones[v * 3 + 2]! > 0 ? bones[v * 3 + 1]! : bones[v * 3]!;
    const onLimb = second >= LEFT_ARM && second < LEFT_LEG;
    const belly = laneOf(1, SITE.BELLY, onLimb ? 0 : bellyShare(x, y, z));
    lanes[v * 2 + 1] = belly;
    if (!onBust(kinds[v * 2]!, kinds[v * 2 + 1]!)) continue;
    const [left, right] = [-1, 1].map((side) => orbShare(side, woman[v * 3]!, woman[v * 3 + 1]!, woman[v * 3 + 2]!));
    // Between the domes both orbs claim a vertex: their shares together never move it past one orb's full lag.
    const total = Math.max(1, left! + right!);
    lanes[v * 2] = laneOf(0, SITE.LEFT_BUST, left! / total);
    if (right! > 0) lanes[v * 2 + 1] = laneOf(1, SITE.RIGHT_BUST, right! / total);
  }
  return lanes;
}

/** Hair and hems pressed into the body keep this share of the way in, and rising ones flare out by this share of the rise: cloth lies on what is under it. */
export const LOOSE_INWARD = 0.1;
/** Who lies has her weight of hair on her head: it keeps this much more of the way in. */
export const LIES_INWARD = 0.35;
export const LOOSE_FLARE = 0.18;

/** Hair that would sink into the ground lies on it, no thicker than this (m), and goes aside by this share of what it was lifted. A strand this share loose lies wholly so. */
export const HAIR_LIES = { thick: 0.02, aside: 0.7, loose: 0.05 } as const;

/** Whether lane `lane` (a vertex's first) names long hair. */
const isHair = (lane: number): boolean => lane > 0 && Math.floor(lane / 2) === SITE.HAIR - LANE_FIRST[0];

/** `out`, the drawn place of the vertex at rest point `rest` with first lane `kinds[at]`, laid on the ground under slot `s`'s head if it is hair that would sink into it. */
export function layHair(rows: Float32Array, s: number, kinds: Float32Array, at: number, rest: THREE.Vector3, out: THREE.Vector3): void {
  const lane = kinds[at]!;
  if (!isHair(lane)) return;
  const row = s * ROW_TEXELS * 4;
  const over = out.y - rows[row + GROUND_LANE]!;
  if (over >= HAIR_LIES.thick) return;
  const lift = (HAIR_LIES.thick * Math.exp(over / HAIR_LIES.thick - 1) - over) * Math.min(1, (lane % 2) / HAIR_LIES.loose);
  _off.set(rest.x, 0, rest.z).multiplyScalar(1 / Math.max(1e-4, Math.sqrt(rest.x * rest.x + rest.z * rest.z))).applyQuaternion(_q.fromArray(rows, row + 4));
  out.x += HAIR_LIES.aside * lift * _off.x;
  out.y += lift;
  out.z += HAIR_LIES.aside * lift * _off.z;
}

/** Adds to `out` what the vertex at rest point `rest` whose lane `which` is `kinds[from + which]` moves by, in slot `s`'s torso's frame. Read here, not handed over: a call that is not inlined boxes it. */
export function addSway(rows: Float32Array, s: number, which: 0 | 1, kinds: Float32Array, from: number, rest: THREE.Vector3, out: THREE.Vector3): void {
  const lane = kinds[from + which]!;
  if (lane === 0) return;
  const pairs = Math.floor(lane / 2);
  const share = lane - 2 * pairs;
  const site = LANE_FIRST[which] + pairs;
  const at = (s * ROW_TEXELS + ORBS_AT + site) * 4;
  let x = rows[at]!;
  const y = rows[at + 1]!;
  let z = rows[at + 2]!;
  if (site === SITE.HAIR || site === SITE.HEM) {
    const off = Math.max(1e-4, Math.sqrt(rest.x * rest.x + rest.z * rest.z));
    const outX = rest.x / off;
    const outZ = rest.z / off;
    const push = LOOSE_FLARE * Math.max(0, y) - (1 - LOOSE_INWARD - (site === SITE.HAIR ? LIES_INWARD * rows[s * ROW_TEXELS * 4 + LYING_LANE]! : 0)) * Math.min(0, x * outX + z * outZ);
    x += outX * push;
    z += outZ * push;
  }
  out.x += share * x;
  out.y += share * y;
  out.z += share * z;
}
