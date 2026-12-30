import { tickAt } from "../ai/civilians/civilian-clock.ts";
import type { CivilianCrowd } from "../ai/civilians/civilian-crowd.ts";
import { radioHome } from "../ai/civilians/feed-signs.ts";
import { radioLine } from "../ai/civilians/rumor-words.ts";
import { HEARD_METRES, storyOnAir } from "../ai/civilians/society-radio.ts";
import { hypot2 } from "../kernel/physics-core.js";
import type { FootHud } from "../hud/hud-store.ts";

/** Listened for this often (s): a story is on the air for a minute. */
const LISTEN_EVERY_S = 1;
/** A story stays on the screen this long (s): the longest is read in about five. Tuned by feel. */
const CAPTION_S = 12;

/** What the player hears of the pirate radio, as words on the screen: each story once, as near its mast as the residents hear it. Drawing only: the city's rows are read, never written. */
export class RadioCaption {
  /** The host's name and her story, while it shows. */
  said: FootHud["said"] = null;
  private left = 0;
  private sinceListened = Infinity;
  /** When the story he heard last was told (tick): it is not shown again. */
  private heard = -1;

  frame(crowd: CivilianCrowd | null, x: number, z: number, hears: boolean, dt: number): void {
    this.left -= dt;
    if (this.left <= 0) this.said = null;
    this.sinceListened += dt;
    if (this.sinceListened < LISTEN_EVERY_S) return;
    this.sinceListened = 0;
    const mast = crowd?.state.map.places[radioHome(crowd.state)];
    if (!hears || crowd === null || mast === undefined || hypot2(mast.x - x, mast.z - z) > HEARD_METRES) {
      this.said = null;
      return;
    }
    const { state } = crowd;
    const story = storyOnAir(state, tickAt(crowd.crowdSeconds));
    if (story === null || story.tick === this.heard) return;
    this.heard = story.tick;
    this.said = radioLine(state, story);
    this.left = CAPTION_S;
  }
}
