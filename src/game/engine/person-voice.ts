import { RADIO_FOUNDER } from "../ai/civilians/civilian-cast.ts";
import { ADULT_AGE } from "../ai/civilians/civilian-ages.ts";
import { dayOf } from "../ai/civilians/civilian-clock.ts";
import { GENDER, RESIDENT_INT, RESIDENT_INT_STRIDE, STREAM } from "../ai/civilians/civilian-constants.ts";
import { residentDraws } from "../ai/civilians/civilian-draws.ts";
import { ageOf, type CityState } from "../ai/civilians/civilian-state.ts";
import { CHILDS_VOICE, DEE_VOICE, MENS_VOICES, type VoiceName, WOMENS_VOICES } from "../present/voice-model.ts";

/** Somebody's own voice: whose of the catalog it is, and how fast it is played: quicker is higher too. */
type PersonVoice = { readonly voice: VoiceName; readonly pace: number };

/** Two with the same voice are told apart by its pace: this much (share) slower or quicker at most. */
const PACE_SPREAD = 0.06;
/** The child's voice is a boy's of about ten: so much quicker for each year under that, slower for each above. */
const CHILDS_AGE = 10;
const PACE_A_YEAR = 0.025;
/** From this age on a voice slows and sinks a little. */
const OLD_AGE = 60;
const OLD_PACE = 0.96;

/** The voice `resident` has all her grown-up life, drawn from who she is: the same on every machine, nothing of it kept or sent. */
export function voiceOfPerson(state: CityState, resident: number, tick: number): PersonVoice {
  if (state.cast[resident]?.member.key === RADIO_FOUNDER) return { voice: DEE_VOICE, pace: 1 };
  const draw = residentDraws(state.seed, resident, STREAM.voice, 0);
  const own = 1 + PACE_SPREAD * (2 * draw() - 1);
  const age = ageOf(state, resident, dayOf(tick, state.startHour));
  if (age < ADULT_AGE) return { voice: CHILDS_VOICE, pace: own + PACE_A_YEAR * (CHILDS_AGE - age) };
  const catalog = state.ints[resident * RESIDENT_INT_STRIDE + RESIDENT_INT.gender] === GENDER.female ? WOMENS_VOICES : MENS_VOICES;
  return { voice: catalog[Math.floor(draw() * catalog.length)]!, pace: age < OLD_AGE ? own : own * OLD_PACE };
}
