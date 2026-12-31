import { CITY_FIELDS } from "./city-fields.ts";
import { MAX_PATH_NODES, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";

/** What of the city's tables is each machine's own. */
const OWN_PARTS: Readonly<Record<string, true>> = { "litter.version": true, "litter.dirty": true, "dogs.dirty": true, "rumors.dirty": true, "outOfCars.newest": true, "outOfCars.heard": true, "parties.saturday": true, "parties.party": true, "parties.calledFor": true, "parties.called": true };

function bytesOf(view: ArrayBufferView): Uint8Array {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

/** Where `first` and `second` differ, however deep, or null; `path` is what they are called. */
function difference(first: unknown, second: unknown, path: string, seen: Set<unknown>): string | null {
  if (Object.is(first, second) || OWN_PARTS[path] || typeof first === "function" || seen.has(first)) return null;
  if (ArrayBuffer.isView(first) && ArrayBuffer.isView(second)) {
    const [mine, theirs] = [bytesOf(first), bytesOf(second)];
    const at = mine.length === theirs.length ? mine.findIndex((byte, index) => byte !== theirs[index]) : 0;
    return at < 0 ? null : `${path}, byte ${at} of ${mine.length} and ${theirs.length}`;
  }
  if (typeof first !== "object" || typeof second !== "object" || first === null || second === null) return `${path}: ${String(first)} and ${String(second)}`;
  seen.add(first);
  if (first instanceof Map || first instanceof Set) return difference([...first], second instanceof Map || second instanceof Set ? [...second] : [], path, seen);
  const others = new Map(Object.entries(second));
  const names = new Set([...Object.keys(first), ...others.keys()]);
  const mine = new Map(Object.entries(first));
  for (const name of names) {
    const found = difference(mine.get(name), others.get(name), `${path}.${name}`, seen);
    if (found !== null) return found;
  }
  return null;
}

/** `table` (`MAX_PATH_NODES` a resident) as far as the legs go that people are on: what lies behind a leg's end is left over from older ones. */
function onLegs(state: CityState, table: Uint16Array | Float32Array): number[][] {
  return Array.from({ length: state.capacity }, (_, resident) => {
    const first = resident * MAX_PATH_NODES;
    return Array.from(table.subarray(first, first + state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.pathCount]!));
  });
}

function isField(name: string): name is keyof CityState {
  return name in CITY_FIELDS;
}

/** The first field in which two cities differ, or null: every field but what `CITY_FIELDS` calls scratch or a machine's own. One that is not in that table is a difference. */
export function cityDifference(first: CityState, second: CityState): string | null {
  for (const name of Object.keys(first)) {
    if (!isField(name)) return `${name} is not in CITY_FIELDS`;
    const field = CITY_FIELDS[name];
    if (field === "scratch" || field === "own") continue;
    // Of the moment each was last packed, not of the city: whether a joiner's people have on what the host's have, `winter-wear.test.ts` asks.
    if (name === "worn") continue;
    const legs = name === "pathNodes" || name === "pathDistance";
    const found = legs ? difference(onLegs(first, first[name]), onLegs(second, second[name]), name, new Set()) : difference(first[name], second[name], name, new Set());
    if (found !== null) return found;
  }
  return null;
}
