/**
 * Close Sculta stills of each car style's lamps in place, from what `showcase-export.mjs --only car-` wrote: body yellow, lids green, bumpers blue, lenses red, cells white, strips
 * magenta, bezels black. Yellow, green or blue inside the red is skin through a lens. No GL.
 *
 *   node scripts/lamp-sheet.mjs --in <export dir> --out <dir> --sculta <binary> [--style police,pickup] [--pose built,stripped] [--end rear]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    in: { type: "string" },
    out: { type: "string" },
    sculta: { type: "string" },
    style: { type: "string", default: "sedan,hatchback,wagon,coupe,pickup,police,monster" },
    pose: { type: "string", default: "built,stripped" },
    end: { type: "string", default: "rear,front" },
  },
});
const [from, out] = [resolve(values.in), resolve(values.out)];
mkdirSync(out, { recursive: true });
const PARTS = [
  ["skin-body", "0.95,0.78,0.10"],
  ["skin-hood", "0.25,0.62,0.30"],
  ["skin-trunk", "0.25,0.62,0.30"],
  ["skin-bumper0", "0.12,0.38,0.95"],
  ["skin-bumper1", "0.12,0.38,0.95"],
];
const LAYERS = [
  ["lens", "0.90,0.08,0.08"],
  ["cell", "0.95,0.95,0.95"],
  ["inlay", "0.90,0.20,0.90"],
  ["bezel", "0.05,0.05,0.05"],
  ["foot", "0.05,0.05,0.05"],
];
/** The eye stands this far (m) off the lamp, turned this much from straight behind it round its side, and lifted. */
const EYE = { off: 1.15, turn: 0.6, lift: 0.22 };
const { kinds } = JSON.parse(readFileSync(join(from, "manifest.json"), "utf8"));
const boundsOf = new Map(kinds.map((entry) => [entry.kind, entry]));

function cameraOn({ min, max }, end) {
  const back = end === "front" ? 1 : -1;
  // The right-hand lamp: the outer 30 cm of the pair, at the outermost station.
  const target = [max[0] - 0.15, (min[1] + max[1]) / 2, end === "front" ? max[2] - 0.06 : min[2] + 0.06];
  const eye = [target[0] + Math.sin(EYE.turn) * EYE.off, target[1] + EYE.lift, target[2] + back * Math.cos(EYE.turn) * EYE.off];
  const zUp = ([x, y, z]) => [x, -z, y];
  return { eye: zUp(eye), target: zUp(target), up: [0, 0, 1], width: 900, height: 700, fov_y_degrees: 32 };
}

for (const style of values.style.split(",")) {
  for (const pose of values.pose.split(",")) {
    for (const end of values.end.split(",")) {
      const kind = `car-${style}-${pose}`;
      const lens = boundsOf.get(`${kind}-lamps-${end}-lens`);
      if (lens === undefined) continue;
      const name = `${style}-${pose}-${end}`;
      const parts = [...PARTS, ...LAYERS.map(([layer, colour]) => [`lamps-${end}-${layer}`, colour])].filter(([part]) => existsSync(join(from, `${kind}-${part}.z.obj`)));
      writeFileSync(join(out, `${name}.sculta`), parts.map(([part, colour], i) => `p${i} = load("${kind}-${part}.z.obj") | mat("m${i}", color=(${colour}), roughness=0.9)\n`).join(""));
      writeFileSync(join(out, `${name}.cam.json`), JSON.stringify(cameraOn(lens, end)));
      execFileSync(values.sculta, ["render", "--no-strict", "--allow-import-dir", from, "--scene", "--camera", join(out, `${name}.cam.json`), "-o", join(out, `${name}.png`), join(out, `${name}.sculta`)], { cwd: from, stdio: "pipe" });
      console.log(join(out, `${name}.png`));
    }
  }
}
