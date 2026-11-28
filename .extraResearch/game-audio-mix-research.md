# Game audio mix: levels, low end and mastering

Owner (2026-11-28, playing the first audio landing live): no engine to hear, "swishes", "ocean waves", "a bee swarm", UI far too loud, almost no bass;
"beefy means LOW". Asked for research into mastering and relative levels for a game like this, and for what a 1970 Nova SS actually sounds like in Hz.
Nine Perplexity answers (`perplexity/2026-11-28-audio-*.md`) were the leads. Only what is marked verified below was checked against its source.

## Verified in the source

- **Loudness target** (Sony ASWG-R001 v1.10, the PDF itself): "the Average Loudness Level of audio content within a title developed for home-based SCE
  platforms should be normalized to a Target Level of -24 (±2) LKFS", portable "-18 (±2) LKFS", "the maximum True Peak Level ... should not exceed -1 dBTP",
  "audio content should be measured as a whole, and should not focus on dialogue, sound effects or music specifically", "for a minimum of 30 minutes".
- **Where a car crash's energy sits** (Neale and Terpstra, *Methodology for Physics-Based Sound Composition in Forensic Visualization*, ASA 2007, real crash-test
  recordings): bands "0-500 Hz, 500-2000 Hz, and 2,000-22,050 Hz"; "an average distribution for low middle and high frequencies distributed as 51%, 30%, and
  19%"; "an average gain of 10 dB between pre-impact and post-impact" over about two seconds; "the bulk of traffic noise ... will come from tire noise, which will
  occur in frequency ranges from 250-2000 Hz"; "Engine noise tends to produce most of its sound in the lower frequencies".
- **Engine firing frequency** is arithmetic, not a citation: a four-stroke of N cylinders fires N x rpm / 120 times a second. A V8 idles (700 rpm) at 47 Hz and
  reaches 400 Hz at 6000 rpm; each bank of a cross-plane V8 fires unevenly at half that rate, which is the burble. So an engine's own fundamental is low only
  at idle: what stays low under high revs is the half orders.

## Not verified (leads only)

- The per-category level table (collisions +3 to +8 dB over the engine, tyres 3 to 8 under, music 6 to 12 under, ambience 12 to 24 under, UI near the engine): the
  answer itself calls these "engineering starting points, not published industry measurements". No source publishes such a table for racing games.
- Playback roll-offs (phones about 150-300 Hz, laptops 100-200 Hz, good headphones 20-40 Hz, subwoofers 20-30 Hz): the cited pages are test-tone sites, not
  measurements. The direction (small speakers lose everything under about 150 Hz) is common knowledge; the numbers are not sourced.
- Nitro drag racing levels (127.5 dB at the fence, 149.3 dB at launch, ground waves at 75-90 Hz): sources not opened.
- FMOD's default of 6 dB per doubling of distance, ducking amounts of 3-9 dB, master compression at 1.2:1 to 2:1 with 1-3 dB of reduction: sources not opened.
- No published spectrum of a 1970 Nova SS exists in what was returned; the answer derives its table from the firing-frequency arithmetic above.

## Measured here (2026-11-28)

A throwaway headless probe on served builds (fleet scene, a pinned seed, the player at the wheel on full throttle, an analyser on each bus, 12 s):

|Bus|Before the audio landing (d8cf8def0)|First audio landing (c661904ab)|Fix (460627079)|
|---|---|---|---|
|Engines, dB RMS|-37.9|-34.5|-31.0|
|Engines, share of energy under 60 Hz|66 %|44 %|80 %|
|Ambient, dB RMS|none|-37.1|-52.0|
|UI, dB RMS / peak|none|-32.1 / -7.5|-44.0 / -19.3|
|Hits, share of energy under 120 Hz|99 %|10 %|55 %|

Per band against the bare generator (a throwaway render of each class's voice at idle, mid and redline): the first landing's layers put 500 Hz-2 kHz about
10 dB over it at a redline on the pedal (saturators driven hard, a noise burst at every firing) and added nothing under 60 Hz there (the thump restarted its
sine at every firing). The fix puts 40-60 Hz 4 to 20 dB over the generator across the revs on the lumpy classes and leaves everything over 500 Hz within 2 dB.

## What it means here

- Buses are levelled against the player's engine, not against full scale: `BUS` and `THUMP` in `src/game/present/audio-mix.ts`.
- A lane's sound is judged in the mix and against the build before it, per bus and per band, before it lands: each of the four audio lanes passed its own
  review and tests, and the mix they made together buried the engine.
- Still open: the whole mix has not been measured against ASWG-R001 (it needs a loudness meter over a long representative run); on small speakers the engine
  now keeps only what it had above 120 Hz before; the idle pulse is 45-53 % deep against the old voice's 59-67 %.
