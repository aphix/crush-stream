import { TruckClock, busRuns } from "../ai/civilians/city-transit.ts";
import { tickAt } from "../ai/civilians/civilian-clock.ts";
import { HOURS_PER_GAME_DAY, MINUTES_PER_GAME_HOUR, NO_PLACE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "../ai/civilians/civilian-constants.ts";
import type { CityState } from "../ai/civilians/civilian-state.ts";
import { readIceCream } from "../ai/civilians/ice-cream.ts";
import { SERVICE } from "../ai/civilians/litter-table.ts";
import { isDarkShut } from "../ai/civilians/society-blackout.ts";
import { withinHours } from "../ai/civilians/society-hours.ts";
import { isDrivenOut } from "../ai/civilians/society-ice-cream.ts";
import { rainsAt } from "../ai/civilians/society-rain.ts";
import { PLACE_NAMES, RANGE_HOUSE } from "../world/openworld/openworld-programme.ts";
import { RANGE_HOST } from "../world/openworld/roof-range.ts";
import type { InteriorKind } from "../world/openworld/walk-graph.ts";
import { fmtClock12 } from "./race-clock.ts";

/** What a marker is of, in the legend's order. `live`: it goes on now and is over some time, so the minimap points to it from its edge. */
export const MARKER_KINDS = {
  iceCream: { label: "Ice cream truck", live: true },
  blackout: { label: "Blackout", live: true },
  golf: { label: "Roof golf", live: false },
  food: { label: "Food and coffee", live: false },
  groceries: { label: "Groceries", live: false },
  bar: { label: "Bars", live: false },
  club: { label: "The Pit", live: false },
  busStop: { label: "Bus stops", live: false },
  police: { label: "Police", live: false },
} as const;
export type MarkerKind = keyof typeof MARKER_KINDS;

/** Whether a marker of `kind` is something going on just now, not a place that is there for good. */
export const isLive = (kind: MarkerKind): boolean => MARKER_KINDS[kind].live;

/** Something in town a player may look for. (x, z): where he has to go, a place's front door; (mapX, mapZ): where it stands on the maps, a place on its building. `note`: whether he can use it now, and until or from when. */
export type CityMarker = { id: string; kind: MarkerKind; name: string; x: number; z: number; mapX: number; mapZ: number; open: boolean; note: string };

/** The city as this machine has it, and its clock (`CivilianCrowd` is one). */
type City = { readonly state: CityState; readonly crowdSeconds: number };

/** What `read` tells of a slot with nothing to show. */
const NOTHING = 0;

/**
 * Where the markers of one kind come from. `slots`: what of the city each is about (a place, a stop, a block), fixed for the city's life. `read`: how things stand with one, as a number that changes
 * whenever its marker would (`NOTHING`: it is not shown), asked every second. `show`: the marker for that number, made only when it is a new one.
 */
type Source = { kind: MarkerKind; slots(state: CityState): number[]; read(city: City, slot: number): number; show(city: City, slot: number, now: number): Shown };

/** What `show` tells of a marker; `at`: where it stands on the maps, if not where he has to go. */
type Shown = Omit<CityMarker, "kind" | "mapX" | "mapZ"> & { at?: { x: number; z: number } };

const PLACE = { open: 1, hours: 2, wreck: 3, dark: 4, rain: 5, unattended: 6 } as const;
const PLACE_NOTES: Readonly<Record<number, string>> = { [PLACE.wreck]: "Closed after a crash", [PLACE.dark]: "Closed, no power", [PLACE.rain]: "Closed in the rain", [PLACE.unattended]: "Nobody runs it right now" };

function placeStands({ state, crowdSeconds: seconds }: City, place: number): number {
  const tick = tickAt(seconds);
  if (state.closedUntilTick[place]! > tick) return PLACE.wreck;
  if (!withinHours(state, place, tick)) return PLACE.hours;
  return isDarkShut(state, place, tick) ? PLACE.dark : PLACE.open;
}

const atHour = (hour: number): string => fmtClock12((hour % HOURS_PER_GAME_DAY) * MINUTES_PER_GAME_HOUR);

function hoursNote({ venues }: CityState, place: number, now: number): string {
  const opens = venues.opensAt[place]!;
  if (now === PLACE.hours) return `Closed, opens ${atHour(opens)}`;
  return opens < 0 ? "Open all day" : `Open until ${atHour(opens + venues.openHours[place]!)}`;
}

/** The places with a room of one of `interiors`. */
function rooms(kind: MarkerKind, interiors: readonly InteriorKind[]): Source {
  return {
    kind,
    slots: ({ map }) => [...map.places.keys()].filter((place) => interiors.includes(map.places[place]!.interior!)),
    read: placeStands,
    show: ({ state }, place, now) => {
      const at = state.map.places[place]!;
      return { id: `place:${place}`, name: at.name, x: at.doorX, z: at.doorZ, at, open: now === PLACE.open, note: PLACE_NOTES[now] ?? hoursNote(state, place, now) };
    },
  };
}

function rangeStands({ state, crowdSeconds: seconds }: City, range: number): number {
  const tick = tickAt(seconds);
  if (rainsAt(state, tick)) return PLACE.rain;
  const keeper = state.seatOwner[state.venues.seatBase[range]! + RANGE_HOST]!;
  return keeper !== NO_PLACE && state.ints[keeper * RESIDENT_INT_STRIDE + RESIDENT_INT.arriveTick]! <= tick ? PLACE.open : PLACE.unattended;
}

const truck = new TruckClock();

/** The truck's round and stop as one number, odd while it stands there and even on its way to it. By the timetable alone, so no machine's picture of the street has a say. */
function truckStands({ state, crowdSeconds: seconds }: City): number {
  const tick = tickAt(seconds);
  if (tick < state.litter.ints[SERVICE.iceCream]! || !readIceCream(state, seconds, truck) || !isDrivenOut(state, tick)) return NOTHING;
  const rounds = state.transit!.iceCream;
  const { leaves, due } = rounds[truck.round]!;
  let stop = 0;
  while (stop < leaves.length && leaves[stop]! <= truck.since) stop++;
  if (stop === leaves.length) return NOTHING;
  return 2 * (1 + stop * rounds.length + truck.round) + (due[stop]! <= truck.since ? 1 : 0);
}

/** One row a kind: a new event in town is one more here and its name in `MARKER_KINDS`. */
const SOURCES: readonly Source[] = [
  {
    kind: "iceCream",
    slots: ({ transit }) => (transit === null || transit.iceCream.length === 0 ? [] : [0]),
    read: truckStands,
    show: ({ state, crowdSeconds: seconds }, _, now) => {
      const rounds = state.transit!.iceCream;
      const at = (now >> 1) - 1;
      const { stops, due, leaves } = rounds[at % rounds.length]!;
      const stop = Math.floor(at / rounds.length);
      readIceCream(state, seconds, truck);
      const time = (since: number): string => fmtClock12(state.startHour * MINUTES_PER_GAME_HOUR + Math.round(seconds - truck.since + since));
      const stands = now % 2 === 1;
      return { id: "iceCream", name: MARKER_KINDS.iceCream.label, x: stops[stop]!.x, z: stops[stop]!.z, open: stands, note: stands ? `Here until ${time(leaves[stop]!)}` : `Here at ${time(due[stop]!)}` };
    },
  },
  {
    kind: "blackout",
    slots: ({ power }) => Array.from({ length: power.blocks }, (_, block) => block),
    read: ({ state, crowdSeconds }, block) => (state.power.isDark(block, tickAt(crowdSeconds)) ? 1 : NOTHING),
    show: ({ state }, block) => ({ id: `blackout:${block}`, name: MARKER_KINDS.blackout.label, ...state.power.middleOf(block), open: true, note: "The power is out" }),
  },
  {
    kind: "golf",
    slots: ({ index }) => [index.placeByName.get(PLACE_NAMES.range) ?? NO_PLACE].filter((place) => place !== NO_PLACE),
    read: rangeStands,
    show: ({ state }, range, now) => {
      const at = state.map.places[range]!;
      return { id: `place:${range}`, name: MARKER_KINDS.golf.label, x: at.doorX, z: at.doorZ, at, open: now === PLACE.open, note: PLACE_NOTES[now] ?? `Open, on the roof of ${RANGE_HOUSE}` };
    },
  },
  rooms("food", ["coffee", "pizza"]),
  rooms("groceries", ["store", "market"]),
  rooms("bar", ["bar"]),
  rooms("club", ["club"]),
  {
    kind: "busStop",
    slots: ({ transit }) => (transit === null ? [] : [...transit.stops.keys()]),
    read: ({ state, crowdSeconds }) => (busRuns(state, state.transit!, crowdSeconds) ? PLACE.open : PLACE.hours),
    show: ({ state }, stop, now) => {
      const { x, z } = state.transit!.stops[stop]!;
      return { id: `bus:${stop}`, name: "Bus stop", x, z, open: now === PLACE.open, note: now === PLACE.open ? "The bus is running" : "No bus right now" };
    },
  },
  rooms("police", ["station"]),
];

function markerOf(kind: MarkerKind, { at, ...shown }: Shown): CityMarker {
  const { x, z } = at ?? shown;
  return { kind, ...shown, mapX: x, mapZ: z };
}

/** The one list of what there is for a player to find in town, which the compass, both maps and the senses show. Read from the city's own rows, which every machine in a room has. */
export class CityMarkers {
  /** The same array for as long as nothing in it changes. */
  list: readonly CityMarker[] = [];
  private readonly slots: { source: Source; slot: number }[];
  /** What `read` said of each slot when `list` was made, and what it says now. */
  private readonly was: Int32Array;
  private readonly now: Int32Array;

  constructor(state: CityState) {
    this.slots = SOURCES.flatMap((source) => source.slots(state).map((slot) => ({ source, slot })));
    this.was = new Int32Array(this.slots.length);
    this.now = new Int32Array(this.slots.length);
  }

  /** The list as `city` stands. Allocates nothing while nothing changes. */
  read(city: City): readonly CityMarker[] {
    let changed = false;
    for (let at = 0; at < this.slots.length; at++) {
      const { source, slot } = this.slots[at]!;
      this.now[at] = source.read(city, slot);
      if (this.now[at] !== this.was[at]) changed = true;
    }
    if (changed) this.make(city);
    return this.list;
  }

  private make(city: City): void {
    this.was.set(this.now);
    this.list = this.slots.flatMap(({ source, slot }, at) => (this.was[at] === NOTHING ? [] : [markerOf(source.kind, source.show(city, slot, this.was[at]!))]));
  }
}
