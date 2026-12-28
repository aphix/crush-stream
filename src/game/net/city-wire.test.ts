import { beforeEach, describe, expect, it } from "vitest";
import { CityWire } from "./city-wire.ts";
import { MSG } from "./codec.ts";
import { idleCrowdLink } from "./crowd-link.test-util.ts";
import { deflate } from "./deflate.ts";
import { messageParts } from "./message-parts.ts";
import { Hub } from "./net-hub.test-util.ts";

const MANY = 50;
const HOST = "host";

describe("given a guest and a host whose every small message unpacks to a megabyte", () => {
  let wire: CityWire;
  let taken: number;
  let part: Uint8Array;
  const guest = new Hub().connect("bc", "R", "guest", "client");
  /** The guest's crowd: it wants whatever city it hears of, as one does whose host names a new one each time. */
  const link = idleCrowdLink({ wantsCity: () => true, hearCity: () => void taken++ });
  const send = (): Promise<void> => wire.take(part, link, () => true);

  beforeEach(async () => {
    wire = new CityWire();
    taken = 0;
    [part] = messageParts(MSG.city, await deflate(new Uint8Array(1 << 20))) as [Uint8Array];
    expect(part.length, "control: one small message (bytes)").toBeLessThan(2000);
  });

  // mutation: sed -i 's/^    if (this.owed === 0 || this.isUnpacking) return;/    if (this.isUnpacking) return;/' src/game/net/city-wire.ts
  it("when cities come that he did not ask for, before the one he asked for and after it, then he takes that one alone", async () => {
    await send();
    expect(taken, "before he asked").toBe(0);
    wire.ask(link, guest, HOST);
    await send();
    expect(taken, "the one he asked for").toBe(1);
    await send();
    expect(taken, "another after it").toBe(1);
    wire.ask(link, guest, HOST);
    wire.forget();
    await send();
    expect(taken, "one from a host he has left").toBe(1);
  });

  // mutation: sed -i 's/^    if (this.owed === 0 || this.isUnpacking) return;/    if (this.owed === 0) return;/' src/game/net/city-wire.ts
  it("when he is made to ask fifty times and fifty come at once, then one is unpacked, and the next that comes after it", async () => {
    await Promise.all(
      Array.from({ length: MANY }, () => {
        wire.ask(link, guest, HOST);
        return send();
      }),
    );
    expect(taken, "of fifty at once").toBe(1);
    await send();
    expect(taken, "with the next one").toBe(2);
  });
});
