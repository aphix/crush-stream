import * as THREE from "three";
import type { DetachPart } from "./car-core.ts";
import type { DeformableCar } from "./car.ts";
import type { CarStyleId } from "./car-variants.ts";
import { LIGHT_BAR_FOOT } from "./car-materials.ts";
import { CABIN_TRIM, FITTING_ATTRIBUTE, FITTING_TONE, PRIMER_ATTRIBUTE } from "./constants.ts";
import { FIT_HITS, type ReadState } from "./fit-states.test-util.ts";
import { PART_KIND, type PartKind } from "./part-geometry.ts";
import { brakeLampUnit, drawnLamp, sideMarkerUnit } from "./part-variants.ts";

/** What a part may sit on, by the name the table prints. */
export type SurfaceName = "body" | "hood" | "boot lid" | "left door" | "right door" | "front cover" | "rear cover" | "grille" | "windshield" | "rear glass" | "left door glass" | "right door glass";

/** A drawn shape: a geometry, the object that places it (a lamp's seat is outside the scene graph), and which of its triangles, by their first vertex. */
export interface Shape {
  geometry: THREE.BufferGeometry;
  object: THREE.Object3D;
  keep?: (vertex: number) => boolean;
}

/** Which eyes look for what shows through a part: a bumper's fan, a panel's few, a lamp's own measure, or those its surface faces. */
export type Eyes = "front" | "rear" | "hood" | "trunk" | "doorL" | "doorR" | "lamp" | "facing" | null;

/** One part of one car and what the game's data binds it to. */
export interface Held {
  kind: string;
  part: string;
  shape: Shape;
  on: SurfaceName[];
  /** What else may lie over that. */
  over: SurfaceName[];
  /** The game's data that says so; null where this checkout has none. */
  source: string | null;
  /** Only its foot touches its surface; a part that does not lies on it whole. */
  foot: boolean;
  /** A sheet let into an opening of its surface and drawn from both sides, wound either way. */
  sheet: boolean;
  /** Built to fold onto its surface in a crash: its travel is no fault, only what of it that surface hides. */
  folds: boolean;
  /** Built to stand inside the shell, drawn only once a panel hangs or is off: judged only by what of it is seen before what is there to hide it. */
  inside: boolean;
  /** Lies on the body's skin as it is drawn, sunk under its panels; any other part is read over that skin before it is sunk. */
  drawn: boolean;
  /** Fills an opening of the skin: judged too by how much of that it leaves bare. */
  fills: boolean;
  /** Which of its vertices, where they are at rest, it still stands on when it tips up on one edge: its travel is theirs. Null for a part that is read whole. */
  stands: ((rest: THREE.Vector3) => boolean) | null;
  eyes: Eyes;
  /** The panel it moves with, and the one it is (which may stand open or be off). */
  rides: DetachPart | null;
  self: DetachPart | null;
  /** The lamp's name in the lamp batch ("head r"). */
  lamp?: string;
}

type Of = (car: DeformableCar) => Held[];

const ENDS = [["front", 0], ["rear", 1]] as const;
const SIDES = [["left", 0, "doorL", PART_KIND.liningL, PART_KIND.mirrorL], ["right", 1, "doorR", PART_KIND.liningR, PART_KIND.mirrorR]] as const;
/** An inlay's rows stand within this far (m) of its band's heights: the middle's crown and the inlay's own lift. */
const BAND_SLACK = 0.03;

const BLANK = { over: [] as SurfaceName[], foot: false, sheet: false, folds: false, inside: false, drawn: false, fills: false, stands: null, rides: null, self: null };

/** The pieces of a bumper's one mesh: its cover, its band's black inlay, its push bar, its lamps, and what keeps to the bumper's own pose (pipes, a hitch). */
type BumperPiece = "cover" | "inlay" | "bar" | "lamps" | "pipes";

interface BumperShape {
  end: "front" | "rear";
  shape: Shape;
  part: DetachPart;
  ride: DeformableCar["coverRides"][number] | undefined;
}

/** Which piece of bumper `i`'s mesh each vertex is in. */
function bumperPiece(car: DeformableCar, i: number): (vertex: number) => BumperPiece {
  const { geometry } = car["bumperMeshes"][i]!;
  const { seat, band } = car.style.bumpers[i === 0 ? "front" : "rear"];
  const tone = geometry.hasAttribute(FITTING_ATTRIBUTE) ? geometry.getAttribute(FITTING_ATTRIBUTE) : null;
  const position = geometry.getAttribute("position");
  // The heights as built: a dented bumper's band is still its band.
  const rest = car["coverRides"]?.[i]?.rest ?? position.array;
  const bar = geometry.userData.bar as { from: number; to: number } | undefined;
  const lampsFrom = (geometry.userData.lamps as { from: number } | undefined)?.from ?? Infinity;
  return (v) => {
    if (v >= lampsFrom) return "lamps";
    if (bar && v >= bar.from && v < bar.to) return "bar";
    if ((tone?.getX(v) ?? 0) === 0) return "cover";
    const y = rest[v * 3 + 1]! + seat.y;
    return tone!.getX(v) === FITTING_TONE.black && band !== undefined && y > band[0] - BAND_SLACK && y < band[1] + BAND_SLACK ? "inlay" : "pipes";
  };
}

/** The pieces of both bumpers' meshes that are `piece`, those that have none left out. */
function bumperShapes(car: DeformableCar, piece: BumperPiece): BumperShape[] {
  return ENDS.flatMap(([end, i]) => {
    const mesh = car["bumperMeshes"][i]!;
    const of = bumperPiece(car, i);
    const keep = (v: number): boolean => of(v) === piece;
    const { index } = mesh.geometry;
    const any = Array.from({ length: index!.count / 3 }, (_, t) => index!.getX(t * 3)).some(keep);
    return any ? [{ end, shape: { geometry: mesh.geometry, object: mesh, keep }, part: car["bumperParts"][i], ride: car["coverRides"]?.[i] }] : [];
  });
}

const covers: Of = (car) => bumperShapes(car, "cover").map(({ end, shape, part, ride }) => ({ ...BLANK, kind: "bumper cover", part: `${end} cover`, shape, on: ["body"], over: ["hood", "boot lid"], source: ride?.verts ? "coverRides.verts" : null, eyes: end, self: part, rides: part }));

const inlays: Of = (car) => bumperShapes(car, "inlay").map(({ end, shape, part, ride }) => ({ ...BLANK, kind: "bumper inlay", part: `${end} inlay`, shape, on: [`${end} cover`], source: ride?.pointApart ? "coverRides.pointApart" : null, eyes: end, rides: part }));

const pushBar: Of = (car) => bumperShapes(car, "bar").map(({ end, shape, part, ride }) => ({ ...BLANK, kind: "push bar", part: "push bar", shape, on: [`${end} cover`], source: ride?.facePoints ? "coverRides.facePoints" : null, foot: true, folds: true, eyes: end, rides: part }));

const pipes: Of = (car) => bumperShapes(car, "pipes").map(({ end, shape, part }) => ({ ...BLANK, kind: "pipes and hitch", part: `${end} pipes`, shape, on: [], source: null, eyes: null, rides: part }));

const bumperLamps: Of = (car) => bumperShapes(car, "lamps").map(({ end, shape, part, ride }) => ({ ...BLANK, kind: "lamp", part: `${end} bumper lamps`, shape, on: [`${end} cover`], over: ["body", "hood", "boot lid"], source: ride?.lamps ? "coverRides.lamps" : null, eyes: "lamp", rides: part }));

const bodyLamps: Of = (car) => car.lamps.map(({ seat, kind, side, bend }) => {
  const lamp = `${kind} ${side > 0 ? "r" : "l"}`;
  return { ...BLANK, kind: "lamp", part: `${lamp} lamp`, shape: { geometry: bend?.bent ?? drawnLamp(car.style, kind, side).geometry, object: seat }, on: ["body"], over: ["hood", "boot lid", "front cover", "rear cover"], source: "Lamp.hold", drawn: true, eyes: "lamp", lamp };
});

const lampFittings: Of = (car) => car.lampFittings.map(({ seat, kind, lid, share, bend }, at) => {
  const side = share?.lamp?.side;
  const lamp = side === undefined ? kind : `${kind} ${side > 0 ? "r" : "l"}`;
  const geometry = kind === "brake" ? brakeLampUnit() : kind === "marker" ? sideMarkerUnit() : (bend?.bent ?? drawnLamp(car.style, kind, side!).geometry);
  const rides = lid === null ? null : lid === car["hood"] ? car["hoodPart"] : car["lidPart"];
  const on: SurfaceName = lid === null ? "body" : lid === car["hood"] ? "hood" : "boot lid";
  // The car seats a high brake lamp on what it meets first from behind, the skin or a fixed rear glass; the anchor names the skin nearest it either way.
  const probed = kind === "brake" && lid === null && paneHolder(car, car.glassPanes.find(({ name }) => name === "rear")!.mesh.parent).rides === null;
  return { ...BLANK, kind: "lamp", part: side === undefined ? `${kind} lamp ${at}` : `${lamp} lamp`, shape: { geometry, object: seat }, on: probed ? ["body", "rear glass"] : [on], over: lid === null ? ["hood", "boot lid"] : [], source: probed ? "addLampFittings' probe" : lid === null ? "LampFitting.anchor" : "LampFitting.lid", eyes: "lamp", rides, lamp };
});

const fittings: Of = (car) => ENDS.flatMap(([end, i]) => {
  const seat = car.partSeats[i === 0 ? PART_KIND.grille : PART_KIND.tailTrim]!;
  if (seat.drawn.getAttribute("position").count === 0) return [];
  const hold = car["coverRides"]?.[i]?.fitting;
  const onLid = seat.parent === car["trunk"];
  const holder: SurfaceName = onLid ? "boot lid" : `${end} cover`;
  const on: SurfaceName[] = [...(hold?.panel?.points.length ? [holder] : []), ...(hold?.body?.points.length ? ["body" as const] : [])];
  const what = i === 0 ? "grille" : "plate";
  const over = (["body", "front cover", "rear cover", "hood", "boot lid"] as const).filter((name) => !on.includes(name));
  return [{ ...BLANK, kind: what, part: what, shape: { geometry: seat.drawn, object: seat }, on, over, source: on.length > 0 ? "coverRides.fitting" : null, foot: true, fills: i === 0, eyes: "facing", rides: onLid ? car["lidPart"] : car["bumperParts"][i] }];
});

const lids: Of = (car) => ([["hood", "hood", 0], ["boot lid", "trunk", 1]] as const).map(([part, mesh, k]) => ({ ...BLANK, kind: part, part, shape: { geometry: car[mesh].geometry, object: car[mesh] }, on: ["body"], source: car["ties"]?.rims[k] ? "ties.rims" : null, foot: true, eyes: mesh, self: car[mesh === "hood" ? "hoodPart" : "lidPart"], rides: car[mesh === "hood" ? "hoodPart" : "lidPart"] }));

const doors: Of = (car) => SIDES.map(([side, i, id]) => {
  const mesh = car.lookMeshes().doors[i]!;
  return { ...BLANK, kind: "door", part: `${side} door`, shape: { geometry: mesh.geometry, object: mesh }, on: ["body"], source: car["ties"]?.rows[2 + i] ? "ties.rows" : null, foot: true, eyes: id, self: car["doorParts"][i]!, rides: car["doorParts"][i]! };
});

const doorCards: Of = (car) => SIDES.map(([side, i, , lining]) => ({ ...BLANK, kind: "door card", part: `${side} door card`, shape: { geometry: car.partSeats[lining]!.drawn, object: car.partSeats[lining]! }, on: [`${side} door`], source: car["doorCardFaces"]?.[i] ? "doorCardFaces" : null, foot: true, eyes: null, rides: car["doorParts"][i]! }));

/** The panel a glass pane hangs in, by its mesh's parent. */
const paneHolder = (car: DeformableCar, parent: THREE.Object3D | null): { on: SurfaceName; rides: DetachPart | null } =>
  parent === car["trunk"] ? { on: "boot lid", rides: car["lidPart"] } : parent === car["doorL"] ? { on: "left door", rides: car["doorParts"][0]! } : parent === car["doorR"] ? { on: "right door", rides: car["doorParts"][1]! } : { on: "body", rides: null };

const glass: Of = (car) => car.glassPanes.map(({ name, mesh, parts }) => {
  const { on, rides } = paneHolder(car, mesh.parent);
  return { ...BLANK, kind: "glass", part: `${name} glass`, shape: { geometry: mesh.geometry, object: mesh }, on: [on], source: rides !== null ? "GlassPane.mesh.parent" : name.startsWith("quarter") ? "GlassPane.rim" : `GlassPane.parts (${parts.join(", ")})`, foot: true, sheet: true, eyes: "facing", rides };
});

const mirrors: Of = (car) => SIDES.map(([side, i, , , kind]) => {
  const onGlass = car.style.door.mirror?.mount === "glass";
  return { ...BLANK, kind: "mirror", part: `${side} mirror`, shape: { geometry: car.partSeats[kind]!.drawn, object: car.partSeats[kind]! }, on: [onGlass ? `${side} door glass` : `${side} door`], source: onGlass ? "door.mirror.mount" : "PartSeat.parent", foot: true, eyes: "facing", self: car["mirrorParts"][i]!, rides: car["doorParts"][i]! };
});

const wipers: Of = (car) => [{ ...BLANK, kind: "wipers", part: "wipers", shape: { geometry: car.partSeats[PART_KIND.wipers]!.drawn, object: car.partSeats[PART_KIND.wipers]! }, on: ["windshield"], source: "PartSeat.parent", foot: true, eyes: "facing" }];

const lightBar: Of = (car) => {
  const [mesh, part] = [car["lightBar"], car["lightBarPart"]];
  // The bar tips about its feet's edge on the side the hit throws it to (`hingePose`); the other edge rises by design.
  const hinge = (car.deform.impactInward.z > 0 ? -1 : 1) * LIGHT_BAR_FOOT.z;
  const stands = ({ x, y, z }: THREE.Vector3): boolean => Math.abs(x) > 0.3 && Math.abs(y - LIGHT_BAR_FOOT.sole) < 1e-6 && Math.abs(z - hinge) < 1e-6;
  return mesh === null || part === null ? [] : [{ ...BLANK, kind: "light bar", part: "light bar", shape: { geometry: mesh.geometry, object: mesh }, on: ["body"], source: `DetachPart.cage (${part.cage})`, foot: true, stands, eyes: "facing", self: part, rides: part }];
};

const trims: Of = (car) => car["trims"].map(({ mesh, cage, door, paint, ride }, at) => {
  const on: SurfaceName = door !== null ? (door === 0 ? "left door" : "right door") : cage === "glassFront" ? "windshield" : cage === "glassRear" ? "rear glass" : "body";
  return { ...BLANK, kind: "window trim", part: `window trim ${at}`, shape: { geometry: mesh.geometry, object: mesh }, on: [on], source: ride ? "TrimFollow.ride" : paint ? "TrimFollow.paint" : `TrimFollow.cage (${cage})`, foot: true, eyes: "facing", rides: door === null ? null : car["doorParts"][door]! };
});

/** What stands inside the shell on the masses' own places (`CarCabin.fit`), and what hides it: a bar its bumper's cover and the skin behind that, the engine bay the nose. */
const insides: Of = (car) => {
  const seats = (kind: PartKind) => car.partSeats.filter((seat) => seat.kind === kind);
  const inner = { ...BLANK, source: "CarCabin.massRest", foot: true, inside: true };
  const bars = seats(PART_KIND.crashBar).map((seat, i) => ({ ...inner, kind: "crash bar", part: `${ENDS[i]![0]} crash bar`, shape: { geometry: seat.drawn, object: seat }, on: ["body", `${ENDS[i]![0]} cover`] as SurfaceName[], over: (i === 0 ? ["grille", "hood"] : ["boot lid"]) as SurfaceName[], eyes: ENDS[i]![0] }));
  const bays = seats(PART_KIND.engineBay).map((seat) => ({ ...inner, kind: "engine bay", part: "engine bay", shape: { geometry: seat.drawn, object: seat }, on: ["body", "front cover"] as SurfaceName[], over: ["grille", "hood"] as SurfaceName[], eyes: "front" as const }));
  return [...bars, ...bays];
};

/** What sits on what, a line a kind. To add a part, add its line: its shape, and the surface the game's own data binds it to. */
export const FIT_KINDS: readonly { kinds: readonly string[]; of: Of }[] = [
  { kinds: ["bumper cover"], of: covers },
  { kinds: ["bumper inlay"], of: inlays },
  { kinds: ["push bar"], of: pushBar },
  { kinds: ["pipes and hitch"], of: pipes },
  { kinds: ["lamp"], of: bodyLamps },
  { kinds: ["lamp"], of: lampFittings },
  { kinds: ["lamp"], of: bumperLamps },
  { kinds: ["grille", "plate"], of: fittings },
  { kinds: ["hood", "boot lid"], of: lids },
  { kinds: ["door"], of: doors },
  { kinds: ["door card"], of: doorCards },
  { kinds: ["glass"], of: glass },
  { kinds: ["mirror"], of: mirrors },
  { kinds: ["wipers"], of: wipers },
  { kinds: ["light bar"], of: lightBar },
  { kinds: ["window trim"], of: trims },
  { kinds: ["crash bar", "engine bay"], of: insides },
];

/** Drawn kinds no line above claims, because nothing in the game's data binds them to a drawn surface: each has a place of its own in the shell. */
export const NO_SURFACE: readonly PartKind[] = [PART_KIND.interior, PART_KIND.seatFront, PART_KIND.seatRear, PART_KIND.wheel, PART_KIND.ladderFrame, PART_KIND.axle];

/** The mesh a surface is drawn in, which of its triangles, and the panel it moves with. */
interface PlacedSurface {
  shape: Shape;
  rides: DetachPart | null;
}

/** Surface `name` as `car` draws it; null for one that is not there now. */
export function surfaceShape(car: DeformableCar, name: SurfaceName): PlacedSurface | null {
  const whole = (mesh: THREE.Mesh, rides: DetachPart | null): PlacedSurface | null => (mesh.visible ? { shape: { geometry: mesh.geometry, object: mesh }, rides } : null);
  const pane = (id: "windshield" | "rear" | "doorL" | "doorR"): PlacedSurface | null => {
    const { mesh } = car.glassPanes.find((one) => one.name === id)!;
    return whole(mesh, paneHolder(car, mesh.parent).rides);
  };
  switch (name) {
    case "body": {
      const { geometry } = car.body;
      const primer = geometry.getAttribute(PRIMER_ATTRIBUTE);
      return { shape: { geometry, object: car.body, keep: (v) => primer.getX(v) !== CABIN_TRIM }, rides: null };
    }
    case "hood": return whole(car["hood"], car["hoodPart"]);
    case "boot lid": return whole(car["trunk"], car["lidPart"]);
    case "left door": return whole(car["doorMeshL"], car["doorParts"][0]!);
    case "right door": return whole(car["doorMeshR"], car["doorParts"][1]!);
    case "front cover":
    case "rear cover": {
      const i = name === "front cover" ? 0 : 1;
      const of = bumperPiece(car, i);
      const mesh = car["bumperMeshes"][i]!;
      return { shape: { geometry: mesh.geometry, object: mesh, keep: (v) => of(v) === "cover" }, rides: car["bumperParts"][i] };
    }
    case "grille": {
      const seat = car.partSeats[PART_KIND.grille]!;
      return seat.drawn.getAttribute("position").count === 0 ? null : { shape: { geometry: seat.drawn, object: seat }, rides: car["bumperParts"][0] };
    }
    case "windshield": return pane("windshield");
    case "rear glass": return pane("rear");
    case "left door glass": return pane("doorL");
    case "right door glass": return pane("doorR");
  }
}

/** The most (cm²) that may show through a part, where a row holds it to that: over it `fit.mjs` fails. */
export const HIDDEN_CM2 = 1;
const DOOR_CM2 = 2;
const PANEL_LIGHT_CM2 = 2;
const PANEL_HARD_CM2 = 10;
/** The monster's gate stands in a tail its bumper's skin laps (12 cm² of it as built): struck on the flank, more of that lap shows. */
const MONSTER_LAP_CM2 = 6;
export const LAMP_CM2 = 0.5;

const LIDS: Record<string, true> = { hood: true, "boot lid": true };
const LID_HITS: readonly ReadState[] = ["corner light", "rear light", "side light", "corner hard", "rear hard", "side hard"];

export function pinnedCm2({ kind, part }: Pick<Held, "kind" | "part">, style: CarStyleId, state: ReadState): number | null {
  if (kind === "lamp" && (state === "built" || state === "open")) return LAMP_CM2;
  if ((kind === "bumper cover" || kind === "bumper inlay") && state === "built") return HIDDEN_CM2;
  if (kind === "door") return state in FIT_HITS || state === "beaten" ? DOOR_CM2 : null;
  if (!LIDS[kind] || !LID_HITS.includes(state)) return null;
  if (state.endsWith("hard")) return PANEL_HARD_CM2;
  return state === "side light" && style === "monster" && part === "boot lid" ? MONSTER_LAP_CM2 : PANEL_LIGHT_CM2;
}
