import type { Hub } from "./net-hub.test-util.ts";
import type { NetPlay } from "./net-play.ts";

/** The hosts' cities that are being packed or unpacked on the machines of a room. That is real work, and a test's clock runs past it: in a game it is done within a frame or two, in a test whole seconds of frames can go by first. */
export class CitiesUnderWay {
  private readonly hub: Hub;
  private under: Promise<void>[] = [];

  constructor(hub: Hub) {
    this.hub = hub;
  }

  /** `net`'s work is waited for from now on. */
  watch(net: NetPlay): void {
    const wire = net["cityWire"];
    const send = wire["send"].bind(wire);
    const take = wire.take.bind(wire);
    wire["send"] = (...given) => this.note(send(...given));
    wire.take = (...given) => this.note(take(...given));
  }

  /** Until none is under way, and what came of it is delivered, as far as the links' delays let it: no time goes by. */
  async settle(): Promise<void> {
    while (this.under.length > 0) {
      await Promise.all(this.under.splice(0));
      this.hub.flush();
    }
  }

  private note(work: Promise<void>): Promise<void> {
    this.under.push(work);
    return work;
  }
}
