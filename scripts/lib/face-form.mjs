// A MakeHuman face made ready for the paint: its own lips give way to one mound, on which the lips' relief is painted, over a groove and a chin that stays outside a crew neck's cone; its nose runs into its brow; its closed eyes lie in sockets.
import { frontAt } from "./fitted-top.mjs";

/** The middle of the lower face: how far (m) under the nose's tip, and how far behind it the skin lies there. */
const PROFILE = [
  [0.026, 0.0148],
  [0.032, 0.0143],
  [0.038, 0.0132],
  [0.044, 0.0165],
  [0.05, 0.022],
  [0.055, 0.0249],
  [0.063, 0.0243],
  [0.068, 0.0278],
  [0.072, 0.0327],
  [0.077, 0.039],
  [0.082, 0.046],
];
/** A grown one's chin, by the same heights: the groove over it is shallow, since one 8 mm over the chin's ridge, a row of the drawn mesh, showed as facets. */
const GROWN_CHIN = new Map([[0.05, 0.0217], [0.055, 0.0244], [0.063, 0.0241], [0.068, 0.0274]]);
const GROWN_PROFILE = PROFILE.map(([under, behind]) => [under, GROWN_CHIN.get(under) ?? behind]);
/** It takes over from the face's own skin over the first stretch (m under the tip) and gives way to it over the second. */
const [FROM, TO] = [[0.018, 0.027], [0.073, 0.082]];
/** Out from the middle it falls back as a circle of this radius (m), and is gone about this far out. */
const [ROUND, WIDE] = [0.03, 0.025];
/** Skin raised (m) `forward` as a bell over `wide` and `tall` about the middle of the nose's bridge. */
const BRIDGE = { wide: 0.009, tall: 0.014, forward: 0.0022 };
/** A closed eye lies in a socket as deep (m) as this behind the line from the cheek to the brow's ridge (at the nose's tip's height and `over` m over the eye), deepest at the eye's middle: a bell `tall` m over a patch `wide` by `high`. */
const SOCKET = { over: 0.0215, deep: 0.0115, tall: 0.0095, wide: 0.017, high: 0.021 };
/** Her brow's ridge, over an eye, is raised. */
const HER_BROW = { over: 0.0265, wide: 0.016, tall: 0.006, forward: 0.0018 };
/** A child's nose is snub: its tip lies back by `snub` (m), a bell this wide and tall about it. */
const SNUB = { wide: 0.014, tall: 0.01, over: 0.002 };
/** The face's skin lies this far (m) ahead. */
const FACE_Z = 0.045;

function smooth([from, to], value) {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

/** How far behind the nose's tip the lower face's middle lies `under` m under it: a smooth curve through `profile`. */
function behindTip(profile, under) {
  const at = Math.min(profile.length - 2, Math.max(0, profile.findLastIndex(([depth]) => depth <= under)));
  const [[y0, z0], [y1, z1]] = [profile[at], profile[at + 1]];
  const slope = (k) => (k <= 0 || k >= profile.length - 1 ? 0 : (profile[k + 1][1] - profile[k - 1][1]) / (profile[k + 1][0] - profile[k - 1][0]));
  const t = Math.min(1, Math.max(0, (under - y0) / (y1 - y0)));
  const [a, b] = [slope(at) * (y1 - y0), slope(at + 1) * (y1 - y0)];
  return z0 + t * (a + t * (3 * (z1 - z0) - 2 * a - b + t * (2 * (z0 - z1) + a + b)));
}

/** How far under his nose's tip the place on a man's face is that lies `under` m under this face's own: straight from one of `places` (his, its own) to the next, and on past the last. */
function asHis(places, under) {
  const at = Math.max(1, Math.min(places.length - 1, places.findIndex(([, own]) => own >= under) + (under > places.at(-1)[1] ? places.length : 0)));
  const [[his0, own0], [his1, own1]] = [places[at - 1], places[at]];
  return his0 + ((under - own0) * (his1 - his0)) / (own1 - own0);
}

/** The face of the x >= 0 half `P` (m) of a body formed in place. `head(v)`: how much of a vertex is the head's; `tip`: the nose's tip; `bridgeY`: the height of its bridge's middle; `eye`: the middle of a closed eye; `under`: how far under the tip (m) his places are that `PROFILE` names, against its own, from the tip down; `deep` and `wide`: how deep and how wide its lower face is to a grown one's; `snub`: how far back its nose's tip lies; `sockets`: how large its sockets are to a grown one's; `isGrown`: whether it is a grown one's; `triangles`: the half's skin. */
export function formFace(P, head, { tip, bridgeY, eye, isHers, isGrown, triangles, under: places = [[0, 0], [1, 1]], deep = 1, wide = 1, snub = 0, sockets = 1 }) {
  const dabs = [{ ...BRIDGE, x: 0, y: bridgeY }, { ...SNUB, x: 0, y: tip.y + SNUB.over, forward: -snub }, ...(isHers ? [{ ...HER_BROW, x: eye.x, y: eye.y + HER_BROW.over }] : [])];
  const face = triangles.filter((corners) => corners.every((v) => head[v] > 0 && P[v * 3 + 2] > FACE_Z && Math.abs(P[v * 3 + 1] - tip.y) < 0.1));
  const column = (y) => frontAt(P, face, eye.x, y);
  const browY = eye.y + SOCKET.over * sockets;
  const [cheek, brow] = [column(tip.y), column(browY)];
  const sinks = new Map();
  for (let v = 0; v < head.length; v++) {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    if (head[v] === 0 || z < FACE_Z) continue;
    const own = Math.min(1, head[v]);
    const under = asHis(places, tip.y - y);
    const formed = own * smooth(FROM, under) * (1 - smooth(TO, under)) * Math.exp(-((x / (WIDE * wide)) ** 4));
    P[v * 3 + 2] += formed * (tip.z - deep * behindTip(isGrown ? GROWN_PROFILE : PROFILE, under) - x ** 2 / (2 * ROUND * wide) - z);
    const [out, over] = [x - eye.x, y - eye.y];
    const inSocket = own * Math.exp(-((out / (SOCKET.wide * sockets)) ** 4) - (over / (SOCKET.high * sockets)) ** 4);
    if (inSocket > 0.001) {
      const floor = cheek + ((brow - cheek) * (y - tip.y)) / (browY - tip.y) - SOCKET.deep * Math.exp(-((over / (SOCKET.tall * sockets)) ** 2));
      sinks.set(v, inSocket * (floor - column(y)));
    }
    for (const dab of dabs) P[v * 3 + 2] += own * dab.forward * Math.exp(-(((x - dab.x) / dab.wide) ** 2) - ((y - dab.y) / dab.tall) ** 2);
  }
  for (const [v, sink] of sinks) P[v * 3 + 2] += sink;
}
