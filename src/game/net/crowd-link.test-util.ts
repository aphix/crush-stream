import type { CrowdLink } from "./net-ports.ts";

/** The open world's crowd as a link that is up and asked nothing, with what a row gives it instead. */
export function idleCrowdLink(given: Partial<CrowdLink> = {}): CrowdLink {
  return {
    seed: 0,
    crowdTime: () => 0,
    eventLog: () => new Float64Array(0),
    hear: () => {},
    packedCity: () => null,
    wantsCity: () => false,
    forgetCity: () => {},
    hearCity: () => {},
    writeBodies: () => {},
    hearBodies: () => {},
    writeFoot: () => false,
    hearFoot: () => {},
    ...given,
  };
}
