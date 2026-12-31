import { PLACE_KIND, SEAT_STRIDE, SECTOR, type InteriorKind, type OpenWorldMap, type Place } from "../../world/openworld/walk-graph.ts";
import { PLACE_HOURS, STORY_PLACE_NAMES } from "./civilian-cast.ts";
import { CLOSED_HOURS_WEIGHT, HOURS_PER_GAME_DAY, NO_SEAT, PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { CityState } from "./civilian-state.ts";
import { CLERK_SPOTS, STAND_SPOTS } from "../../world/openworld/walk-graph.ts";
import { LEG_PURPOSES, VENUES, codesOf, flagsOf } from "./resident-spine.ts";

/** What a place is to the people who go there: the interaction table and the hours choose by it. */
export const VENUE = codesOf(VENUES);
const VENUE_ROWS = Object.values(VENUES);
const VENUE_COUNT = VENUE_ROWS.length;

const VENUE_OF_INTERIOR: Readonly<Record<InteriorKind, number>> = { rowhome: VENUE.home, coffee: VENUE.coffee, bar: VENUE.bar, office: VENUE.office, store: VENUE.shop, school: VENUE.school, station: VENUE.office, laundry: VENUE.laundry, barber: VENUE.barber, pizza: VENUE.diner, garage: VENUE.office, club: VENUE.club, parlor: VENUE.redLamp, church: VENUE.church, shelter: VENUE.home, lofts: VENUE.home, cards: VENUE.cardRoom, market: VENUE.supermarket };
/** A trade in another's building, or a lot with none, by what it does. */
const VENUE_OF_SECTOR: Readonly<Record<string, number | undefined>> = { [SECTOR.burial]: VENUE.graveyard, [SECTOR.art]: VENUE.studio, [SECTOR.club]: VENUE.club, [SECTOR.cards]: VENUE.cardRoom, [SECTOR.redLamp]: VENUE.redLamp };
/** Exteriors with no interior name their venue by their facade style. */
const VENUE_OF_STYLE: Readonly<Record<string, number>> = { cornerstore: VENUE.shop, supermarket: VENUE.supermarket };

/** The venue of a place: its interior, else its facade style, else its kind (a hangout without an interior is a park). */
function venueOf(place: Place): number {
  const byInterior = place.interior === undefined ? undefined : VENUE_OF_INTERIOR[place.interior];
  if (byInterior !== undefined) return byInterior;
  const byTrade = VENUE_OF_SECTOR[place.sector] ?? VENUE_OF_STYLE[place.style];
  if (byTrade !== undefined) return byTrade;
  switch (place.kind) {
    case PLACE_KIND.home:
      return VENUE.home;
    case PLACE_KIND.work:
      return VENUE.office;
    case PLACE_KIND.food:
      return VENUE.diner;
    case PLACE_KIND.shop:
      return VENUE.shop;
    case PLACE_KIND.hangout:
      return VENUE.park;
    case PLACE_KIND.transit:
      return VENUE.transit;
    default:
      return VENUE.other;
  }
}

const SEATED_BY_VENUE = flagsOf(VENUE_ROWS, (row) => row.seated);
const COUNTER_BY_VENUE = flagsOf(VENUE_ROWS, (row) => row.counter);

const ADULTS_BY_VENUE = flagsOf(VENUE_ROWS, (row) => "adults" in row);

/** Venues nobody under age is let into (`admits`). */
export function isForAdults(venue: number): boolean {
  return ADULTS_BY_VENUE[venue] === 1;
}

/** Customers of these sit down when a seat is free. */
export function isSeatedVenue(venue: number): boolean {
  return SEATED_BY_VENUE[venue] === 1;
}

/** Venues where a customer buys at a counter: they are served first, then sit. */
export function isCounterVenue(venue: number): boolean {
  return COUNTER_BY_VENUE[venue] === 1;
}

/** Venues whose room people who do not work there are drawn in: served at a counter, or straight to a seat (a school's desks). */
export function hasRoomFor(venue: number): boolean {
  return COUNTER_BY_VENUE[venue] === 1 || SEATED_BY_VENUE[venue] === 1;
}

/** One byte per purpose, 1 for walks that end standing at a door in the street rather than inside (drawn there, and witnessed): the drawing asks of every civilian every frame. */
const OUTDOOR_BY_PURPOSE = flagsOf(LEG_PURPOSES, (row) => row.outdoor);

export function isOutdoorPurpose(purpose: number): boolean {
  return OUTDOOR_BY_PURPOSE[purpose] === 1;
}

function intOf(state: CityState, resident: number, field: number): number {
  return state.ints[resident * RESIDENT_INT_STRIDE + field]!;
}

/** Whether `resident`, at a place, is out where the street sees her and she sees it: at a door or a kerb, or at a place in the open. */
export function isOutOfDoors(state: CityState, resident: number): boolean {
  const purpose = intOf(state, resident, RESIDENT_INT.legPurpose);
  return isOutdoorPurpose(purpose) || (purpose !== PURPOSE.busAway && state.map.places[intOf(state, resident, RESIDENT_INT.place)]!.openAir !== undefined);
}

/** Where `resident`, at a place in the open, has her spot, into `out`; false for somebody who has none. */
export function openAirSpot(state: CityState, resident: number, out: { x: number; z: number }): boolean {
  const place = state.map.places[intOf(state, resident, RESIDENT_INT.place)]!;
  const spot = intOf(state, resident, RESIDENT_INT.seat);
  if (place.openAir === undefined || spot === NO_SEAT) return false;
  out.x = place.seats![spot * SEAT_STRIDE]!;
  out.z = place.seats![spot * SEAT_STRIDE + 1]!;
  return true;
}

/** Whether `place`, of venue `venue`, has a door people go in and out by: not a stop, nor a park; a church is reckoned a park, and has one. */
export function hasDoor(place: Place, venue: number): boolean {
  if (venue === VENUE.park) return place.openAir === undefined && (place.storeys > 0 || place.onRowhomeRoof === true);
  return venue !== VENUE.transit && venue !== VENUE.other;
}

/** Opening hours [from, to) by venue when the map gives none (a window may wrap midnight; none: open at all hours). */
const DEFAULT_HOURS: readonly (readonly [number, number] | null)[] = VENUE_ROWS.map((row) => row.hours);

const NO_MEALS = [0, 0] as const;
const MEALS_BY_VENUE: readonly (readonly [number, number])[] = VENUE_ROWS.map((row) => ("meals" in row ? row.meals : NO_MEALS));

/** Whether the kitchen of a place of `venue` cooks at `hour`: a bar's by day and early evening, when it is a restaurant. */
export function cooksAt(venue: number, hour: number): boolean {
  const meals = MEALS_BY_VENUE[venue]!;
  return hour >= meals[0] && hour < meals[1];
}

/** Whether `hour` falls in [from, to) on a clock that wraps midnight. */
export function isHourIn(hour: number, from: number, to: number): boolean {
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** What the map says about a place's kind of venue, hours and seats, once: `hourWeight` holds `HOURS_PER_GAME_DAY` weights per place (1 open, `CLOSED_HOURS_WEIGHT` shut). */
export type VenueIndex = {
  venueOf: Uint8Array;
  /** Places with a door of each venue, but for those of `STORY_PLACE_NAMES`. */
  byVenue: readonly Int32Array[];
  hourWeight: Float32Array;
  /** The hour a place opens (-1: open at all hours) and how many hours it stays open from then: its staff's shifts keep to them. */
  opensAt: Int8Array;
  openHours: Uint8Array;
  /** Seats of a place are numbered `seatBase[place]` + seat for the owner table; `seatCount` all of them, `stoopCount` the leading ones that are on the stoop. */
  seatBase: Int32Array;
  seatCount: Uint16Array;
  stoopCount: Uint16Array;
  /** Standing spots after the seats of a place with a counter and its standing spots (`Place.standSpots`): `standCount` for customers (`STAND_SPOTS` by the counter, then the room's `Place.standRoom`), then `clerkCount` for staff. */
  standCount: Uint8Array;
  clerkCount: Uint8Array;
  /** Every seat and standing spot of every place: the size of the owner table. */
  seatTotal: number;
};

export function buildVenueIndex(map: OpenWorldMap): VenueIndex {
  const placeCount = map.places.length;
  const venue = new Uint8Array(placeCount);
  const hourWeight = new Float32Array(placeCount * HOURS_PER_GAME_DAY);
  const opensAt = new Int8Array(placeCount).fill(-1);
  const openHours = new Uint8Array(placeCount).fill(HOURS_PER_GAME_DAY);
  const seatBase = new Int32Array(placeCount);
  const seatCount = new Uint16Array(placeCount);
  const stoopCount = new Uint16Array(placeCount);
  const standCount = new Uint8Array(placeCount);
  const clerkCount = new Uint8Array(placeCount);
  const byName = new Map<string, readonly [number, number]>(PLACE_HOURS.map((entry) => [entry.place, [entry.from, entry.to]]));
  let seatTotal = 0;
  for (let place = 0; place < placeCount; place++) {
    const entry = map.places[place]!;
    venue[place] = venueOf(entry);
    const window = entry.hours ?? byName.get(entry.name) ?? DEFAULT_HOURS[venue[place]!] ?? null;
    for (let hour = 0; hour < HOURS_PER_GAME_DAY; hour++) hourWeight[place * HOURS_PER_GAME_DAY + hour] = window === null || isHourIn(hour, window[0], window[1]) ? 1 : CLOSED_HOURS_WEIGHT;
    if (window !== null) {
      opensAt[place] = window[0];
      openHours[place] = (window[1] - window[0] + HOURS_PER_GAME_DAY) % HOURS_PER_GAME_DAY;
    }
    seatBase[place] = seatTotal;
    seatCount[place] = entry.seats === undefined ? 0 : Math.floor(entry.seats.length / SEAT_STRIDE);
    stoopCount[place] = Math.min(seatCount[place]!, entry.stoopSeats ?? 0);
    const counted = entry.counter !== undefined && entry.standSpots !== undefined;
    standCount[place] = counted ? STAND_SPOTS + (entry.standRoom?.length ?? 0) : 0;
    clerkCount[place] = counted ? CLERK_SPOTS : 0;
    seatTotal += seatCount[place]! + standCount[place]! + clerkCount[place]!;
  }
  const byVenue = Array.from({ length: VENUE_COUNT }, (_, kind) => Int32Array.from(Array.from({ length: placeCount }, (_, place) => place).filter((place) => venue[place] === kind && map.places[place]!.doorNode >= 0 && !STORY_PLACE_NAMES.includes(map.places[place]!.name))));
  return { venueOf: venue, byVenue, hourWeight, opensAt, openHours, seatBase, seatCount, stoopCount, standCount, clerkCount, seatTotal };
}
