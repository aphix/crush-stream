/** What a TV shows, by number: `off` when nobody watches it, else a channel; the last two are video games. */
export const CHANNEL = { off: 0, ball: 1, cartoon: 2, weather: 3, news: 4, movie: 5, racer: 6, jumper: 7 } as const;
export type Channel = (typeof CHANNEL)[keyof typeof CHANNEL];
/** Whether `channel` is a game somebody plays, not a program somebody watches. */
export const isPlayed = (channel: number): boolean => channel === CHANNEL.racer || channel === CHANNEL.jumper;
export const CHANNEL_COUNT = Object.keys(CHANNEL).length;
