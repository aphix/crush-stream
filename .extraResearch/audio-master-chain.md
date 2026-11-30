# Audio master chain: EQ placement, sub-bass, loudness targets, browser mixing

2026-11-29. Five Perplexity answers (`perplexity/2026-11-29-master-eq-placement.md`, `-master-eq-moves.md`, `-game-loudness-targets.md`, `-subbass-before-limiter.md`,
`-web-audio-game-mixing.md`, in the main checkout) were the leads for the master bus of a racing game (engines, impacts, tyres, ambience, music).

## How verified

The answers are Perplexity's. Each claim kept below was checked at the URL given beside it, by reading the page or PDF text; nothing here rests on the answers' own prose.
Most EQ sources are music-mixing blogs and vendor pages, not game or standards documents: they are labelled so. The loudness numbers come from the standards themselves.
One number (a high-pass raising the peak) was also reproduced with a throwaway biquad script (below).

Dropped (could not be verified, or only the answer-writer's inference):

- Presence **boost** of +0.5 to +1 dB at 2-4 kHz on the master: the only master-bus source says a presence **cut** of -0.5 to -1 dB if the mix is harsh.
- The answer's Q values for master moves (low shelf Q 0.5-0.7, low-mid bell Q 0.7-1.2, presence Q 0.7-1.0): no page gives Q for a master-bus move; only generic Q advice (kept below).
- High-pass slope "12-18 dB/oct": the pages say 6-12, 12, or 12 or 24 dB/oct (kept below).
- Low shelf "+0.5 to +1 dB at 60-90 Hz": the page gives 60-80 Hz and "subtle", not a gain; kept as that.
- "Optional body control 400-500 Hz, up to -1 dB": no page; folded into the 300-500 Hz cut.
- Xbox "-24 LUFS" and "-1 dBTP is the safe Xbox ceiling": no Xbox document in the answer's sources or found; the answer itself says it was not located.
- "Adding inaudible sub-bass makes the master quieter", "energy at 25-60 Hz contributes strongly to perceived weight", "2-4 dB more limiter headroom after HPF" (the last is an illustrative
  sentence on the Producer's Bible page, not a measurement): inference or unmeasured prose.
- "Game audio consistency comes more from stem balance and dynamics than from master EQ": the Speedstorm blog describes those tools but never says master EQ matters less; inference.
- The answer's recommended bus diagram and "normalize at build time, not continuously": the answerer's design, not from a source (the libraries' own loudness features are kept below).
- "Battle-tested, widely used, actively maintained" for the mixer libraries as a group: not true of the ones with a master chain (see Browser mixing).
- Tone.js "custom sidechain routing", Howler "pooling": not in the READMEs read.
- Not opened (not needed once the primary documents were read): flux.audio, ansoaudio.com, rtw.com, stephenschappler.com, ITU-R REP BS.2434, the diva-portal thesis, audiokinetic.com,
  removevocals.ai, geargeeksgaming.com, generalistprogrammer.com, masteringbox.com, waves.com, soundslikeyoumusic.com, vocalcut.com, twisbyrecords.com, reddit. Opened, nothing kept:
  pixelsonly.racing (player-side headphone EQ, not a master chain), kernaudio.io (per-track corrective-before-creative advice, no master-bus claim beyond what luvlang/Tegeler say).

## Master-chain order

No standard fixes the order of EQ, compressor and limiter; it is practitioner convention. The pages agree on three things.

| Claim | Verdict | Source |
|---|---|---|
| Corrective EQ (cuts, rumble, resonances) goes **before** the compressor so the detector sees what is kept | Verified (convention, vendor/blog pages) | <https://luvlang.studio/blog/mastering-chain-order-explained>: "Corrective EQ goes before compression. Creative/tonal EQ can go after."; <https://audiospectra.net/mastering-chain-order/>: default HPF, corrective EQ, compression, tonal EQ, ... limiter |
| Both orders are legitimate; pre-compression EQ changes the gain reduction, post-compression EQ does not | Verified | <https://www.tegeler.com/en-US/News/Details/204>: quotes Mike Senior (SOS 2009) "pre-compression EQ can alter the gain-reduction action of the compressor, but post-compression EQ won't"; recommends EQ first for a one-EQ chain, names the counter-view ("Both orders are legitimate"); the sandwich (cuts before, boosts after) is Bonedo's. <https://musicproductionwiki.com/articles/mixing-eq-guide> ("Both approaches are valid"; corrective before, creative after) |
| EQ must not come **after** the limiter: a boost there lifts peaks over the ceiling, so limit again | Verified | <https://luvlang.studio/blog/mastering-chain-order-explained> ("EQ after the limiter"); <https://audiospectra.net/mastering-chain-order/> ("nothing goes after it except a loudness meter") |
| Any filter after the limiter can add overshoot | Verified (primary, AES) | AES TD1004.1.15-10, appendix: "Lowpass filtering can add overshoots, so lowpass filtering (if used) should occur before the peak limiter"; a post-limiter path with a high-pass needs its -3 dB point below 0.15 Hz to keep overshoot under 0.1 dB. <https://aes.org/wp-content/uploads/2024/01/AESTD1004_1_15_10.pdf> |
| Mastering compression is gentle: 1.5:1 to 2:1, 1-3 dB of reduction, slow attack | Verified (rule of thumb) | <https://audiospectra.net/mastering-chain-order/>; <https://www.tegeler.com/en-US/News/Details/204> ("one to three dB is normal on a whole record") |
| A shipped game's master bus: compressor then hard limiter, no master EQ | Verified (one example, GitHub) | Sakura Rally `docs/AUDIO.md`: "Master [Compressor -10 dB 2:1 20 ms/250 ms] [HardLimiter ceiling -1 dB]"; its low-passes sit on the Music and SFX buses; SFX peaks <= -1 dBFS. <https://github.com/SummerEngine/sakura-rally/blob/main/docs/AUDIO.md> |

## Sub-bass / high-pass

| Claim | Verdict | Source |
|---|---|---|
| A gentle master high-pass at 20-30 Hz to remove inaudible energy that wastes limiter headroom | Verified (rule of thumb, not a standard) | <https://musicproductionwiki.com/bible/high-pass-filter> ("The standard mastering HPF sits between 20-30 Hz with a gentle 6-12 dB/oct slope ... wastes limiter headroom"); <https://musicproductionwiki.com/articles/eq-cheat-sheet> (mix bus: 20-30 Hz, 6-12 dB/oct); <https://luvlang.studio/blog/mastering-chain-order-explained> (12 dB/oct at 25-30 Hz); <https://audiospectra.net/mastering-chain-order/> (20-25 Hz, 12 or 24 dB/oct) |
| Why: sub-audible energy drives the compressor/limiter detector (pumping, wasted gain reduction) | Verified as practitioner assertion; no measurement on any page | <https://luvlang.studio/blog/mastering-chain-order-explained> ("causes compressors and limiters to react to energy you cannot hear"); <https://musicproductionwiki.com/bible/high-pass-filter>; <https://www.tegeler.com/en-US/News/Details/204> |
| A high-pass can **raise** the peak (phase shift re-aligns a flat-topped wave); filter before the limiter | Verified; number reproduced | <https://producer.news/articles/high-pass-filters-why-cutting-the-sub-raises-the-peak/>: 24 dB/oct HPF at 30 Hz on a fully clipped 50 Hz wave, peak +8.7 dB (RMS -0.1 dB); synthetic kick+bass loop +3.0 dB unclipped, +5.6 / +7.2 dB after 3 / 6 dB of clipping; linear phase still +0.9 to +1.9 dB; "Filter before the limiter." Reproduced here (4th-order Butterworth, 48 kHz, 50 Hz square at 30 Hz): +8.64 dB, plain sine -0.07 dB; heavily clipped sine +5.8 dB; 2nd order at 25 Hz: +6.3 dB on the square. A worst-case waveform, not a typical mix |
| Filtering and resampling in the game's own DSP can raise peaks, so leave headroom | Verified (primary, Sony) | ASWG-R001 consideration (e): "real-time digital signal processing ... such as resampling and filtering can cause peak signal levels to increase considerably, and headroom must be left". <http://gameaudiopodcast.com/ASWG-R001.pdf> |
| Do not high-pass wanted bass: intentional sub is the point | Verified (advice only) | <https://musicproductionwiki.com/bible/high-pass-filter> (above 30 Hz "will audibly affect the kick drum and bass of most modern productions") |

## Starting EQ moves (master bus)

No source gives a game master-EQ curve. Every row below is a **rule of thumb, not a standard**, from a music-mixing page; Sakura Rally (above) shipped with none. Compare bypassed at matched loudness.

| Move | Frequency | Gain | Q / slope | Source that says it |
|---|---|---|---|---|
| High-pass | 20-30 Hz | n/a | 6-12 dB/oct (12 or 24 per audiospectra) | <https://musicproductionwiki.com/articles/eq-cheat-sheet>, <https://audiospectra.net/mastering-chain-order/> |
| Low shelf cut | around 100-200 Hz | -0.5 to -1.5 dB | not given | <https://musicproductionwiki.com/articles/eq-cheat-sheet> |
| Low shelf boost (weight) | 60-80 Hz | "subtle"; bus moves are 0.5-2 dB | not given | <https://musicproductionwiki.com/articles/mixing-eq-guide> |
| Mud cut, bell | 300-500 Hz (cheat sheet), 200-350 Hz (guide) | -0.5 to -1.5 dB | "moderate Q" | <https://musicproductionwiki.com/articles/eq-cheat-sheet>, <https://musicproductionwiki.com/articles/mixing-eq-guide> |
| Presence cut if harsh | 2-4 kHz | -0.5 to -1 dB | not given | <https://musicproductionwiki.com/articles/eq-cheat-sheet> |
| High shelf, air | 10-16 kHz | +0.5 to +1.5 dB (cheat sheet; the guide's per-track example is +2-3 dB above 10 kHz) | not given | <https://musicproductionwiki.com/articles/eq-cheat-sheet> |
| Tonal EQ after the compressor | broad | +-1-2 dB | wide, Q 1.0 or lower | <https://audiospectra.net/mastering-chain-order/> |

Generic: boosts wide (Q 0.5-1.5), cuts narrow (Q 5-10) (<https://musicproductionwiki.com/articles/mixing-eq-guide>); a mastering EQ works in whole decibels, "one dB of shelf above 10 kHz is audible on a full mix; three is a different
record" (<https://www.tegeler.com/en-US/News/Details/204>). Speedstorm's audio director got clarity from compressors, sidechain/auto-ducking, stripping unneeded frequencies per sound, and rotating three major sounds;
he also suggests dynamic EQ that "temporarily attenuate[s] certain frequency ranges" (<https://gameaudioinsights.com/>, a blog, no master-EQ settings).

## Loudness and true-peak targets

| Document | Integrated target | True peak | Notes | URL |
|---|---|---|---|---|
| Sony ASWG-R001 v1.10 (Aug 2013), SCE platforms | home -24 (+-2) LKFS; portable -18 (+-2) LKFS | max -1 dBTP | measure the whole mix, not dialogue/SFX/music alone, for at least 30 min of representative play; BS.1770-3 + EBU Tech 3341 meters; LKFS = LUFS; the target was moved from -23 to -24 to match ATSC and ARIB | <http://gameaudiopodcast.com/ASWG-R001.pdf> |
| EBU R 128 (2014), broadcast | -23.0 LUFS, +-0.5 LU (+-1.0 LU for live) | max -1 dBTP | gated; measure the whole programme | <https://tech.ebu.ch/docs/r/r128-2014.pdf> |
| AES TD1004.1.15-10, **streaming** and network files, not games | between -20 and -16 LUFS | max -1.0 dBTP | safety limiter at -1.0 dBTP before the encoder; "highly dynamic" content needs -23 LUFS or lower | <https://aes.org/wp-content/uploads/2024/01/AESTD1004_1_15_10.pdf> |
| Blog, not a document: Speedstorm audio director | "-23 LUFS for consoles, -16 LUFS for mobile" | not given | conflicts with Sony's -24 / -18 for Sony platforms; do not cite as a standard | <https://gameaudioinsights.com/> |

Our own measurement against ASWG-R001 is still open (see `game-audio-mix-research.md`).

## Browser mixing practice

| Claim | Verdict | Source |
|---|---|---|
| Web Audio supports modular routing for mixing/effect architectures; the spec aims to cover game-audio-engine capabilities; it has a `DynamicsCompressorNode` and no limiter or loudness node | Verified (the last by absence in the spec text) | <https://www.w3.org/TR/webaudio/> |
| zvuk: named buses with FX inserts, master headroom + soft limiter (`limiter: { threshold: -1 }`), sidechain ducking, snapshots, voice limits/stealing, batch preload with loudness normalize, MIT, zero deps; "Built for slot and casino audio" | Verified at the README; 7 stars, last push 2026-11-24, so young, not battle-tested | <https://github.com/schmooky/zvuk/blob/main/README.md> |
| live-mix: tracks, groups, sends, one master with a fixed unbypassable true-peak limiter and BS.1770-4 LUFS meters, offline render equal to live | Verified at the README; `0.x` pre-release, "API changes in minor versions", not on npm, 0 stars, last push 2026-11-27 | <https://github.com/kieranklaassen/live-mix> |
| margoengine mixer: buses, sends, ducking, EQ/compressor/limiter (limiter ceiling guaranteed against a BS.1770 four-phase estimate, 11-sample lookahead), `measureLoudness` (BS.1770 K-weighting, gated), `normalizeLoudness` (defaults target -23 LUFS, maxTruePeak -1 dBTP), deterministic `renderOffline` | Verified at the package README; 0.1.0, 0 stars, last push 2026-11-30 UTC; the README says "Neither is on npm yet" while the registry page lists 0.1.0 | <https://github.com/scottcampbelldata/margoengine/blob/main/packages/mixer/README.md>, <https://www.npmjs.com/package/@margoengine/mixer> |
| Howler.js: Web Audio with HTML5 fallback, sprites, groups, spatial plugin; its README lists no buses, ducking, limiter or loudness | Verified; 25,473 stars, last push 2025-11-23 (a year old) | <https://github.com/goldfire/howler.js> |
| Tone.js: "Web Audio framework for making interactive music"; repo has Compressor, Limiter, MultibandCompressor, Meter, MidSide components | Verified (file listing + README); 14,986 stars, last push 2026-11-20; a music framework, not a game mixer | <https://github.com/Tonejs/Tone.js> |
| Game practice: compressors, sidechains and auto-ducking to make space | Verified (one shipped game, Speedstorm) | <https://gameaudioinsights.com/> |

Verdict: the widely used libraries (Howler, Tone) are not master-chain mixers; the ones with a master limiter and loudness meter (zvuk, live-mix, margoengine) are new and barely used. A hand-built bus graph on the Web Audio
nodes, as this repo has, is the supported route. The three newer libraries are worth reading for their loudness and true-peak code, not for adoption on reputation.
