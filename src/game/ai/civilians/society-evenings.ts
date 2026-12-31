import { PURPOSE, RESIDENT_INT, RESIDENT_INT_STRIDE } from "./civilian-constants.ts";
import type { Evenings } from "./civilian-plan.ts";
import { cueBench, cueWayHome, morningAfter } from "./society-antics.ts";
import { endHungryStay } from "./society-hunger.ts";
import { callFriendsOut, takeHouseholdOut } from "./society-invitations.ts";
import { cueStay } from "./society-nightlife.ts";
import { stayInTogether } from "./society-nights-in.ts";
import { keepCompany } from "./society-outings.ts";
import { goPlay } from "./society-play.ts";
import { endStreetStay } from "./society-street.ts";
import { keepNight } from "./society-tenants.ts";
import { VENUE } from "./society-venues.ts";

const alone = new Int32Array(1);

/** Evenings and meals out as `decideResident` asks about them. */
export const EVENINGS: Evenings = {
  keepCompany: (state, resident, tick) => {
    endStreetStay(state, resident, tick);
    endHungryStay(state, resident, tick);
    return keepNight(state, resident, tick) || keepCompany(state, resident, tick);
  },
  stayIn: stayInTogether,
  goOut: (state, resident, current, tick) => takeHouseholdOut(state, resident, current, tick) || callFriendsOut(state, resident, current, tick) || goPlay(state, resident, tick),
  morningAfter,
  afterwards: (state, resident, current, tick) => {
    const purpose = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.legPurpose];
    if (purpose === PURPOSE.drink) cueStay(state, resident);
    else if (purpose === PURPOSE.sleepRough) cueBench(state, resident, tick);
    else if (state.venues.venueOf[current] === VENUE.bar) {
      alone[0] = resident;
      cueWayHome(state, alone, 1, tick);
    }
  },
};
