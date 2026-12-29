import { hypot2 } from "../../kernel/physics-core.js";
import { WAY } from "../../world/openworld/walk-graph.ts";
import type { CopClimbs } from "./cop-climbs.ts";
import { CRIME_STEP_SECONDS } from "./crime-constants.ts";
import type { FootCops } from "./foot-cops.ts";
import type { FootArrestPorts, FootBody, Spot } from "./offence-source.ts";

/** He is at the ladder within this far (m) of where one steps onto it, and has so long (s) for the way there. */
const AT_LADDER = 0.9;
const WALK_SECONDS = 25;
/** His cop comes after him once he is so far (m) down. */
const COP_AFTER = 2.6;
/** He is off the ladder with his feet this near (m) its floor. He has so long (s) a metre for it, and so much more; his cop has that for all the way down after him. */
const AT_FLOOR = 0.7;
const DOWN_SECONDS_PER_METRE = 1;
const DOWN_SLACK_SECONDS = 8;

const STAGE = { none: 0, walks: 1, climbs: 2, follows: 3 } as const;

/** An arrest on a roof: the cop walks him to the nearest way down, he climbs down it, or in at the house's hatch, and his cop after him; from its foot they go as from anywhere in the street. */
export class RoofCustody {
  private stage: number = STAGE.none;
  private way = -1;
  private cop = -1;
  private stagedFor = 0;
  /** What is under way has taken longer than it can. */
  isStuck = false;
  private readonly foot: Spot = { x: 0, z: 0 };
  /** Read as it goes: the law's climbs are made after its players. */
  private readonly law: { readonly climbs: CopClimbs; readonly cops: FootCops };
  private readonly body: FootBody;

  constructor(law: { readonly climbs: CopClimbs; readonly cops: FootCops }, body: FootBody) {
    this.law = law;
    this.body = body;
  }

  get active(): boolean {
    return this.stage !== STAGE.none;
  }

  /** Where they come down to the street. */
  get street(): Spot {
    return this.foot;
  }

  /** Cop `cop` has cuffed him on roof `roof`: false where nothing leads down from it. */
  begin(cop: number, roof: number): boolean {
    this.way = roof < 0 ? -1 : this.law.climbs.wayDown(roof, this.body.x, this.body.z);
    if (this.way < 0) return false;
    this.law.climbs.footOf(this.way, this.foot);
    this.cop = cop;
    this.enter(STAGE.walks);
    return true;
  }

  end(): void {
    this.stage = STAGE.none;
    this.isStuck = false;
  }

  /** The two are in the street at the foot of the way, however far they had got: a guest whose own law lags behind the host's. */
  cutDown(engine: FootArrestPorts | null): void {
    const { climbs, cops } = this.law;
    if (climbs.isUp(this.cop)) climbs.bringDown(this.cop, this.way);
    else cops.backOnStreet(this.cop);
    engine?.goesIn();
    this.end();
  }

  private enter(stage: number): void {
    this.stage = stage;
    this.stagedFor = 0;
    this.isStuck = false;
  }

  /** One grid step, `engine` his own machine's (null on any other): true once both are in the street. */
  step(engine: FootArrestPorts | null): boolean {
    const { body, cop } = this;
    const { climbs, cops } = this.law;
    const way = climbs.routes.ways[this.way]!;
    this.stagedFor += CRIME_STEP_SECONDS;
    if (this.stage === STAGE.walks) {
      climbs.goFor(cop, way.roof);
      cops.aimX[cop] = body.x + (body.x - way.topX) * 0.5;
      cops.aimZ[cop] = body.z + (body.z - way.topZ) * 0.5;
      engine?.led(way.topX, way.topZ);
      this.isStuck = this.stagedFor >= WALK_SECONDS;
      if (hypot2(body.x - way.topX, body.z - way.topZ) > AT_LADDER) return false;
      engine?.climbsDown(this.way);
      this.enter(STAGE.climbs);
      return false;
    }
    if (this.stage === STAGE.climbs) {
      if (body.feet < way.top - COP_AFTER) climbs.goFor(cop, -1);
      this.isStuck = this.stagedFor >= (way.top - way.foot) * DOWN_SECONDS_PER_METRE + DOWN_SLACK_SECONDS;
      if (body.feet > way.foot + AT_FLOOR) return false;
      climbs.goFor(cop, -1);
      this.enter(STAGE.follows);
      return false;
    }
    this.isStuck = this.stagedFor >= way.top * DOWN_SECONDS_PER_METRE + DOWN_SLACK_SECONDS;
    if (climbs.isUp(cop)) return false;
    // Down the stairs of the house, and out at its door with the cop.
    if (way.kind === WAY.hatch) engine?.goesIn();
    this.end();
    return true;
  }
}
