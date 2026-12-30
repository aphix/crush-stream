import { hypot2 } from "../kernel/physics-core.js";
import { fitted, type Take } from "./dummy-garments.ts";
import { DOME } from "./dummy-loft.ts";
import { restFits } from "./dummy-fit.ts";
import { measureHead, RIM_AT, type Head } from "./dummy-head.ts";
import { BARE, BUILD, CAPPED, HEAD, ROLE, smooth, type Fit, type Ring, type Shell } from "./dummy-rig.ts";

/** The people's hair, lofted on each build's head: the body's own section at each height, then the style's volume off it. */

/** Directions (rad from straight ahead) a style's values are given at: the forehead, the temple, the sideburn, over the ear, behind it, the nape. */
const KNOTS = [0, 0.7, 1.2, 1.75, 2.35, Math.PI] as const;
type Round = readonly [front: number, temple: number, sideburn: number, ear: number, behind: number, back: number];

/** `round` at `away` rad from straight ahead, eased between its knots. */
function along(round: Round, away: number): number {
  let k = 0;
  while (k + 2 < KNOTS.length && away > KNOTS[k + 1]!) k++;
  return round[k]! + (round[k + 1]! - round[k]!) * smooth(KNOTS[k]!, KNOTS[k + 1]!, away);
}

/**
 * A short hairstyle by direction: its hairline (the share of the head's height over the chin it comes down to), how far (m)
 * it stands off the scalp just over the hairline (`edge`), and how far over the top of the head (`top`).
 */
type HairStyle = { hairline: Round; edge: Round; top: Round };
/** The men's (the reference's man and cop): close at a high hairline (thicker there it overhangs its own edge like a cap), lifting to full over the top, sideburns, the ears clear, down to the nape. */
const SHORT_HAIR: HairStyle = {
  hairline: [0.82, 0.8, 0.56, 0.64, 0.42, 0.3],
  edge: [0.003, 0.003, 0.003, 0.005, 0.005, 0.004],
  top: [0.025, 0.018, 0.017, 0.017, 0.018, 0.016],
};
/** The president's: a full front swept up and over the brow, the sides combed back over the tops of the ears. */
const SWEPT_HAIR: HairStyle = {
  hairline: [0.78, 0.79, 0.56, 0.58, 0.4, 0.3],
  edge: [0.014, 0.012, 0.006, 0.018, 0.014, 0.01],
  top: [0.046, 0.038, 0.03, 0.03, 0.024, 0.018],
};
/** Hair rises from the hairline to its edge's depth over this share of the head's height: a long shallow ramp, so where it meets the skin it is a curve and not one ring's step. */
const RISE = 0.16;
/** It lifts from its edge's depth to full over the top over this share of the head's height above the ramp. */
const LIFT = 0.05;
/** The scalp is painted hair from this share of the head's height above the hairline: about where the ramp comes proud of the skin, so no paint shows below the hair and the face print keeps the forehead. */
const PAINT_RISE = 0.09;
/** Where it has not grown it lies this far (m) under the skin, or over the face (within `FACE_AWAY` rad of straight ahead, under `FACE_TOP` of the head's height) at this share of the scalp's radius: a ring's hull bridges the face's hollows. */
const TUCK = 0.01;
const SINK_SHARE = 0.5;
const FACE_AWAY = [0.9, 1.3] as const;
const FACE_TOP = [0.66, 0.74] as const;
/** Rings this far (m) apart, the top one this far under the crown; a section any nearer the top is a few points. */
const RING_STEP = 0.0075;
const TOP_GAP = 0.006;
/** 24 sides: 6 clumps round the head, each 4 sides wide, `CLUMP_DEPTH` m proud. */
const SIDES = 24;
const CLUMPS = 6;
const CLUMP_DEPTH = 0.0025;
/** The clumps sweep round this far (rad) per metre down: combed, not ribbed. */
const CLUMP_TWIST = 18;
/** The scalp's axis (x, z): inside every build's head, so each side's ray leaves it once. */
const AXIS = [0, 0] as const;

/** The share of the head's height over the chin above which the scalp is painted hair, `away` rad from straight ahead: under the men's hair's edge, so no paint shows below it. */
export function scalpHairline(away: number): number {
  return along(SHORT_HAIR.hairline, away) + PAINT_RISE;
}

/**
 * Where her long hair opens round her face (m): under an arc that falls away from her side parting (`part`, on her left) as `arc` times the square of the way off it round her head (by x alone it ran level along her temple, a step; the parting counts less toward her ears and not at all behind them, where left and right are alike), `line` of her head's height over her chin at the
 * parting, and ahead of an edge down each side, `side` rad from straight ahead at `eyes`, farther back below and farther ahead over them by `back` rad a metre, `backMost` rad at the most: over the temple, before
 * the ear, under it at the jaw. The two run into each other at her temple over about `corner` (m).
 */
const OPENING = { part: 0.015, line: 0.83, arc: 6, side: 1.04, eyes: 1.62, back: 2.6, backMost: 0.3, corner: 0.018 } as const;
/** An edge round her head is measured at this radius (m). */
const HEAD_ROUND = 0.085;
/** The painted hair reaches this far (m) out from under the lofted hair's edge, which steps a ring at a time. */
const HER_PAINT_UNDER = 0.004;
/** Her parting shows as a line of scalp this wide (m, half) from the hairline back to `PART_BACK` m behind her middle. */
const PART_HALF = 0.0013;
const PART_BACK = 0.03;

/** The men's painted hairline by direction, as `HairStyle.hairline`: at theirs in front, `PAINT_RISE` under where the loft comes out, and a little under it at the temple, over the edge where the scalp's own hair colour ends. */
const PAINTED_HAIRLINE: Round = [0.82, 0.765, 0.545, 0.64, 0.42, 0.3];

const glsl = (value: number): string => value.toFixed(4);
const asPrinted = (value: number): number => Number(glsl(value));

/** The painted hair's edges, as the GLSL below prints them and the node graph (`dummy-paint-nodes.ts`) reads them: his hairline by direction between the knots, hers over her face and down its sides (m). */
export function hairEdges() {
  const [his, hers] = [measureHead(restFits().man), measureHead(restFits().woman)];
  const tall = hers.top - hers.chin;
  return {
    his: { chin: asPrinted(his.chin), tall: asPrinted(his.top - his.chin), knots: KNOTS.map(asPrinted), line: PAINTED_HAIRLINE.map(asPrinted) },
    hers: { ...OPENING, top: asPrinted(hers.chin + OPENING.line * tall), round: HEAD_ROUND, under: HER_PAINT_UNDER, partHalf: PART_HALF, partBack: PART_BACK },
  };
}

/** GLSL: how far (m) a head's rest point is into the men's painted hair, under 0 on bare skin; `ragged` (m) moves the edge. */
export function hisHairEdgeGlsl(): string {
  const { chin, tall, knots, line } = hairEdges().his;
  const steps = knots.slice(1).map((to, k) => `line = mix(line, ${glsl(line[k + 1]!)}, smoothstep(${glsl(knots[k]!)}, ${glsl(to)}, away));`);
  return `
float hisHairEdge(vec3 p, float ragged) {
  float away = atan(abs(p.x), p.z);
  float line = ${glsl(line[0]!)};
  ${steps.join("\n  ")}
  return p.y + ragged - ${glsl(chin)} - line * ${glsl(tall)};
}`;
}

/** How far (m) her rest point (x, y, z) is into her long hair, under 0 in its opening; `top` is the hairline's height at her parting. */
function intoHerHair(x: number, y: number, z: number, top: number): number {
  const { part, arc, side, eyes, back, backMost, corner } = OPENING;
  const edge = side + Math.min(backMost, Math.max(-backMost, back * (eyes - y)));
  const over = y - top + arc * (HEAD_ROUND * Math.atan2(x, z) - part * Math.max(0, z / hypot2(x, z))) ** 2;
  const beside = HEAD_ROUND * (Math.atan2(Math.abs(x), z) - edge);
  return (over + beside + hypot2(over - beside, corner)) / 2;
}

/** GLSL: the same for her painted hair (`intoHerHair`), and how much of a point of her lofted hair is the scalp in her parting (`t`: a pixel's width, m). */
export function herHairEdgeGlsl(): string {
  const { top, part, arc, side, eyes, back, backMost, corner, round, under, partHalf, partBack } = hairEdges().hers;
  return `
float herHairEdge(vec3 p, float ragged) {
  float edge = ${glsl(side)} + clamp(${glsl(back)} * (${glsl(eyes)} - p.y), ${glsl(-backMost)}, ${glsl(backMost)});
  float off = ${glsl(round)} * atan(p.x, p.z) - ${glsl(part)} * max(0.0, p.z / length(p.xz));
  float over = p.y + ragged - ${glsl(top)} + ${glsl(arc)} * off * off;
  float beside = ${glsl(round)} * (atan(abs(p.x), p.z) - edge) + 0.3 * ragged;
  return 0.5 * (over + beside + length(vec2(over - beside, ${glsl(corner)}))) + ${glsl(under)};
}
float herParting(vec3 p, float t) {
  float half_ = max(${glsl(partHalf)}, 0.5 * t);
  float line = 1.0 - smoothstep(0.5 * half_, 1.5 * half_, abs(p.x - ${glsl(part)}));
  return line * min(1.0, ${glsl(partHalf)} / half_) * smoothstep(${glsl(-partBack)}, ${glsl(-partBack + 0.02)}, p.z) * step(${glsl(top)}, p.y);
}`;
}

/** Side `k` of `sides`' angle round the axis (from +x toward +z, the loft's). */
const angleOf = (k: number, sides: number): number => ((k + 0.5) * 2 * Math.PI) / sides;

/** `shell` under a round top `rise` m over its first ring. */
function domed(shell: Shell, rise: number): Shell {
  const first = shell.rings[0]!;
  const dome = DOME.map(([up, scale]): Ring => [first[0] + up * rise, first[1], first[2], first[3], first[4], first[5], first[6]!.map((radius) => radius * scale), first[7]]);
  return { ...shell, rings: [...dome, ...shell.rings], top: (1 - DOME[0][0]) * rise };
}

/** `style`'s hair over `head`, riding the head bone, drawn on `kinds`. */
function shortHair(fit: Fit, head: Head, style: HairStyle, kinds: number): Shell {
  const height = head.top - head.chin;
  // From the lowest hairline up: a ring all under the skin shows nothing, but where the president's neck runs in under his ears it came 1 mm through it.
  const lowest = head.chin + Math.min(...style.hairline) * height;
  const ys: number[] = [];
  for (let y = head.top - TOP_GAP; y > lowest; y -= RING_STEP) ys.push(y);
  const scalp = fitted(fit, (vertex) => fit.neckWeight[vertex] === 1, ys.map((y) => ({ y, out: 0, role: ROLE.HAIR })), { bone: HEAD, kinds, sides: SIDES, axis: AXIS });
  const rings = scalp.rings.map((ring): Ring => {
    const share = (ring[0] - head.chin) / height;
    const radii = ring[6]!.map((under, k) => {
      const angle = angleOf(k, SIDES);
      const away = Math.acos(Math.sin(angle));
      const line = along(style.hairline, away);
      const edge = along(style.edge, away);
      const depth = edge + (along(style.top, away) - edge) * smooth(line + LIFT, 1, share);
      // None at the hairline: there one clump's side stood up as a step.
      const clump = CLUMP_DEPTH * smooth(line + RISE / 2, 1, share) * Math.sin(CLUMPS * angle + CLUMP_TWIST * (head.top - ring[0]));
      const sunk = under - TUCK - (under * (1 - SINK_SHARE) - TUCK) * smooth(FACE_AWAY[1], FACE_AWAY[0], away) * smooth(FACE_TOP[1], FACE_TOP[0], share);
      return sunk + (under + depth + clump - sunk) * smooth(line, line + RISE, share);
    });
    return [ring[0], 1, 1, ring[3], ring[4], 1, radii, ring[7]];
  });
  return domed({ ...scalp, rings }, TOP_GAP + style.top.reduce((sum, depth) => sum + depth, 0) / style.top.length);
}

/**
 * Her hair's outline (m) by height over her chin: half width, and reach ahead of and behind its axis; eased between rows.
 * Beside her cheek it stands 1 to 3 cm off her head, as hair does that falls from the crown: 5 cm is a helmet. It rests on her shoulders `HAIR_END` m up.
 */
const OUTLINE: readonly (readonly [over: number, halfWidth: number, ahead: number, behind: number])[] = [
  [0.235, 0.045, 0.054, 0.052],
  [0.206, 0.067, 0.075, 0.072],
  [0.174, 0.08, 0.085, 0.087],
  [0.13, 0.088, 0.087, 0.094],
  [0.086, 0.093, 0.09, 0.096],
  [0.048, 0.092, 0.085, 0.096],
  [0, 0.094, 0.075, 0.098],
  [-0.08, 0.103, 0.065, 0.104],
];
const HAIR_END = 1.436;
/** It lies at least this far (m) off her head and neck, and this far over the top of her head. */
const HAIR_THICK = 0.008;
const CROWN_THICK = 0.011;
/** It thickens to the crown's over the top of her head, from this share of its height. */
const CROWN_FROM = 0.8;
/** Under a cap it stands this far (m) off her head over the cap's rim (the cap's crown is 0.008 out, so the hair lies inside it), and is whole again by `JOIN_AT` of her head's height. */
const CAPPED_OUT = 0.003;
const JOIN_AT = 0.62;
/** It falls about this z (m): inside her head and her neck (the throat's front is near z = 0), so every side's ray leaves her once. */
const HAIR_AXIS_Z = -0.03;
const HAIR_SIDES = 32;
/** The street body keeps these of them, close together about her face, where an even eighth of 32 has two. */
const STREET_SIDES = [0, 3, 4, 6, 8, 10, 12, 17, 23, 28] as const;
/** ...and three rings of her bare crown and of the fall: both ends, and the one this share of the way down, found, as the sides are, by where hair and skin are seen from six sides. */
const STREET_CROWN = 0.5;
const STREET_FALL = 0.53;
const HAIR_STEP = 0.012;
/**
 * At the opening's edge it comes out of her skin at one even slope, `EDGE_SLOPE` m up for each m of hair, and goes in at the same: only an even slope is cut by the skin where the edge is and not at the nearest ring,
 * which was a flight of steps. `OPEN_FROM` to `OPEN_DIVE` m into her face it dives to `OPEN_SINK_SHARE` of the head's radius.
 */
const EDGE_SLOPE = 1;
const OPEN_FROM = 0.015;
const OPEN_DIVE = 0.04;
const OPEN_SINK_SHARE = 0.5;
/** Its ends curl in onto her shoulders over the last `END_BAND` m, `TUCK_UNDER` m under the skin, a lock's middle `END_JAG` m lower than the gap beside it; the pole under them sits inside her. */
const END_BAND = 0.05;
const END_JAG = 0.06;
const TUCK_UNDER = 0.008;
const END_POLE = 0.01;
/** Its locks: `WAVES` round, `WAVE_DEPTH` m deep, alike on her left and right, each a whole lock's width farther back every `WAVE_TURN` m down. */
const WAVES = 8;
const WAVE_DEPTH = 0.0085;
const WAVE_TURN = 0.3;
/** How far round the waves her hair is (rad) at the cosine `ahead` off straight ahead, `down` m under her crown: a lock's middle every whole turn past a quarter. */
const wavePhase = (ahead: number, down: number): number => WAVES * Math.acos(ahead) - (2 * Math.PI * down) / WAVE_TURN;
/** The share of the hair's sway each lock takes, from her face back, left and right by turns, and how much less the gaps beside it take: hair that hangs or flies has uneven ends. */
const LOCK_SHARES = [0.94, 0.72, 0.62, 1, 0.86, 0.66, 1, 0.8] as const;
const GAP_LOSS = 0.12;
/** The top of every build's head (m, rest): where the waves are counted from. */
const LOCK_TOP = 1.74;
/** Her head and neck under the hair: off the arms, within this |x| (m) of her middle (her trapezius under the ends, not her shoulders). */
const UNDER_HAIR_X = 0.1;

/** Her outline's (half width, ahead, behind) at `over` m over her chin. */
function outlineAt(over: number): readonly [number, number, number] {
  const k = OUTLINE.findIndex((row) => row[0] <= over);
  if (k <= 0) return k === 0 ? [OUTLINE[0]![1], OUTLINE[0]![2], OUTLINE[0]![3]] : [OUTLINE.at(-1)![1], OUTLINE.at(-1)![2], OUTLINE.at(-1)![3]];
  const [high, low] = [OUTLINE[k - 1]!, OUTLINE[k]!];
  const t = smooth(low[0], high[0], over);
  return [low[1] + t * (high[1] - low[1]), low[2] + t * (high[2] - low[2]), low[3] + t * (high[3] - low[3])];
}

/** Her hair's radius about its axis on side `k` over `under` (her body's) at `y`, bare or under a cap. */
function longRadius(under: number, k: number, y: number, head: Head, capped: boolean): number {
  const share = (y - head.chin) / (head.top - head.chin);
  const angle = angleOf(k, HAIR_SIDES);
  const [across, ahead] = [Math.cos(angle), Math.sin(angle)];
  const into = intoHerHair(under * across, y, HAIR_AXIS_Z + under * ahead, head.chin + OPENING.line * (head.top - head.chin));
  const [halfWidth, front, back] = outlineAt(y - head.chin);
  const volume = 1 / Math.sqrt((across / halfWidth) ** 2 + (ahead / (ahead > 0 ? front : back)) ** 2);
  const crest = Math.sin(wavePhase(ahead, head.top - y));
  const wave = WAVE_DEPTH * crest;
  const bare = Math.max(under + HAIR_THICK + (CROWN_THICK - HAIR_THICK) * smooth(CROWN_FROM, 1, share), volume) + wave;
  const hair = capped ? under + CAPPED_OUT + (bare - under - CAPPED_OUT) * smooth(RIM_AT, JOIN_AT, share) : bare;
  const end = HAIR_END + (END_JAG / 2) * (1 - crest) * (1 - 0.8 * smooth(-0.3, 0.4, ahead));
  const shown = under - TUCK_UNDER + (hair - under + TUCK_UNDER) * smooth(end, end + END_BAND, y);
  const depth = shown - under;
  if (into > 0) return under + (depth > 0 ? depth * Math.tanh((into * EDGE_SLOPE) / depth) : depth);
  const edge = under + into * EDGE_SLOPE;
  return edge + (under * OPEN_SINK_SHARE - edge) * smooth(OPEN_FROM, OPEN_DIVE, -into);
}

/** The share of her hair's sway that rest point (x, y, z) of it takes: its lock's, a little less beside the lock's middle. */
export function lockShare(x: number, y: number, z: number): number {
  const phase = wavePhase(Math.cos(Math.atan2(x, z - HAIR_AXIS_Z)), LOCK_TOP - y);
  const lock = 2 * Math.floor(phase / (2 * Math.PI) + 0.25) + Number(x > 0);
  return LOCK_SHARES[((lock % LOCK_SHARES.length) + LOCK_SHARES.length) % LOCK_SHARES.length]! * (1 - (GAP_LOSS / 2) * (1 - Math.sin(phase)));
}

/** Who wears the long hair: a girl on the plain body, whose head is 1 cm wider, has it over the whole skull too. */
const LONG_HAIRED = BUILD.WOMAN | BUILD.GIRL;

/** Her long wavy hair: a crown bare and one under a cap, each down to `JOIN_AT` of her head's height, then the fall to her shoulders. */
function longHair(fit: Fit, head: Head): Shell[] {
  const join = head.chin + JOIN_AT * (head.top - head.chin);
  // Evenly from end to end: a last ring just over the join was a crease all round her head.
  const evenly = (from: number, to: number): number[] => {
    const steps = Math.ceil((from - to) / HAIR_STEP);
    return Array.from({ length: steps + 1 }, (_, k) => from - (k * (from - to)) / steps);
  };
  const crownYs = evenly(head.top - TOP_GAP, join);
  const fallYs = evenly(join, HAIR_END);
  const underHair: Take = (vertex) => fit.shoulderWeight[vertex]! < 1 && fit.hipWeight[vertex] === 0 && Math.abs(fit.rest[vertex * 3]!) < UNDER_HAIR_X;
  const shell = (ys: readonly number[], kinds: number, capped: boolean): Shell => {
    const body = fitted(fit, underHair, ys.map((y) => ({ y, out: 0, role: ROLE.LOCKS })), { bone: HEAD, kinds, sides: HAIR_SIDES, axis: [0, HAIR_AXIS_Z] });
    return { ...body, skinned: "hair", sways: "hair", coarseSides: STREET_SIDES, rings: body.rings.map((ring): Ring => [ring[0], 1, 1, ring[3], ROLE.LOCKS, 1, ring[6]!.map((under, k) => longRadius(under, k, ring[0], head, capped)), ring[7]]) };
  };
  const forStreet = (from: Shell, middle: number): Shell => {
    const last = from.rings.length - 1;
    return { ...from, coarseRings: [0, Math.round(middle * last), last] };
  };
  return [
    forStreet(domed(shell(crownYs, LONG_HAIRED | BARE, false), TOP_GAP + CROWN_THICK), STREET_CROWN),
    { ...shell(crownYs, LONG_HAIRED | CAPPED, true), top: TOP_GAP + CAPPED_OUT },
    forStreet({ ...shell(fallYs, LONG_HAIRED, false), bottom: END_POLE }, STREET_FALL),
  ];
}

/** How deep the scalp lies under hair (0 not, 1 wholly) by how far (m) a place is in from the hairline: at the line hair is as thin as the skin is near. */
const UNDER_HAIR = [0.008, 0.032] as const;
/** Her scalp is hidden from this share of the head's height up: lower her hair hangs clear of her neck. */
const HER_SCALP = [0.45, 0.6] as const;

/** How much of rest point (x, y, z) on `build`'s `head` lies under its hair, bare-headed or in a cap: 0 where somebody's skin or painted hair may be seen. */
export function underHair(build: number, head: Head, x: number, y: number, z: number): number {
  const height = head.top - head.chin;
  const share = (y - head.chin) / height;
  if (share < HER_SCALP[0]) return 0;
  const hers = smooth(...UNDER_HAIR, intoHerHair(x, y, z, head.chin + OPENING.line * height)) * smooth(...HER_SCALP, share);
  if (build === BUILD.WOMAN) return hers;
  const style = build === BUILD.PORTLY ? SWEPT_HAIR : SHORT_HAIR;
  // Under a cap's edge his short hair is painted on his skin.
  const his = smooth(...UNDER_HAIR, Math.min(share - along(style.hairline, Math.acos(z / Math.max(hypot2(x, z), 1e-6))), share - RIM_AT) * height);
  return build === BUILD.PORTLY ? his : Math.min(his, hers);
}

/** The hair of `build` over its fitted `head`. */
export function hairFor(build: number, fit: Fit, head: Head): Shell[] {
  if ((build & BUILD.MAN) !== 0) return [shortHair(fit, head, SHORT_HAIR, BUILD.MAN | BARE)];
  if (build === BUILD.PORTLY) return [shortHair(fit, head, SWEPT_HAIR, BUILD.PORTLY | BARE)];
  return longHair(fit, head);
}
