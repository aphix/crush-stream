/** How long (s) a guest shows nobody while the host's city is on its way; then he works it out from the host's event log, as he does for a city he was in from its start. */
const CITY_WAIT_SECONDS = 4;
const NO_KEY = -1;

/** A guest on his way into the host's city: he asks for it once, and has nobody drawn until it is there, so he is never in another one. */
export class CityAwaited {
  /** The crowd key (`OpenWorldDirector.seed`) of the city asked for. */
  private key = NO_KEY;
  private waited = 0;
  private city: Uint8Array | null = null;

  /** Whether the city of `key` is to be asked for: once. */
  ask(key: number): boolean {
    if (this.key === key) return false;
    this.forget();
    this.key = key;
    return true;
  }

  /** The host's city, as his crowd packed it; one nobody asked for is dropped. */
  hear(city: Uint8Array): void {
    if (this.key !== NO_KEY) this.city = city;
  }

  /** A frame of `wallDt` s without a crowd of the host's city: whether it is asked for, has yet to come and may still. */
  isWaiting(wallDt: number): boolean {
    if (this.key === NO_KEY || this.city !== null) return false;
    this.waited += wallDt;
    return this.waited < CITY_WAIT_SECONDS;
  }

  /** The city that has come since the last call, or null. One that comes after the wait is still the host's, and worth starting again with. */
  take(): Uint8Array | null {
    const { city } = this;
    this.city = null;
    return city;
  }

  forget(): void {
    this.key = NO_KEY;
    this.waited = 0;
    this.city = null;
  }
}
