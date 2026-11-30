# Web Audio libraries: spatial audio, Doppler, distance filtering, voice limiting

Consolidated 2026-11-29 from two Perplexity answers (spatial/3D audio libraries; Doppler and voice management in
Web Audio libraries). The prose of those answers was treated as leads; each claim below was checked against the
source named beside it on 2026-11-29. Anything not checked is dropped (listed at the end).

## Verified

| Claim | Source checked | Result |
|---|---|---|
| The current Web Audio spec has no Doppler (the `PannerNode` has no velocity or doppler factor), so Doppler is library or game code | `WebAudio/web-audio-api` `index.bs`, `w3.org/TR/webaudio/`: no occurrence of "doppler" | confirmed |
| Howler has no Doppler: the answer said its spatial API exposes velocity and `dopplerFactor` | `goldfire/howler.js` `src/howler.core.js`, `src/plugins/howler.spatial.js`, `README.md`: no "doppler" and no "velocity" in any of them | **the answer was wrong** |
| Howler's sound pool default is 5 | `howler.core.js`: `html5PoolSize = 10` | **the answer was wrong** (10, and it pools HTML5 audio nodes) |
| Howler's spatial plugin adds positioning, distance model, rolloff, ref distance, cones, no occlusion or reverb | `howler.spatial.js` carries `pannerAttr`, `refDistance`, `rolloffFactor`, `distanceModel` (96 hits) and nothing on Doppler | confirmed |
| `THREE.PositionalAudio` uses HRTF panning | `three.js/src/audio/PositionalAudio.js`: `panningModel = 'HRTF'` | confirmed; this repo overrides it to `equalpower` (`PANNING_MODEL` in `present/motor-sound.ts`) because HRTF costs too much on phones |
| The 2012 W3C working draft planned voice dropping (priority attribute on an `AudioNode`) | `w3.org/TR/2012/WD-webaudio-20121213/`: a "Voice Dropping" section and "An AudioNode can have a `priority` attribute to help determine the relative importance of the voices" | confirmed for that draft only; not in the current spec |
| Licences and activity of the libraries | GitHub API, same day | Howler MIT, 25.5k stars, last push 2025-11-23. Tone.js MIT, 15.0k, 2026-11-20. Resonance Audio Apache-2.0, 543 stars, **archived**, last push 2022-09. Omnitone Apache-2.0, 920, 2026-10-22. Steam Audio Apache-2.0, 3.0k, 2026-11-20. Babylon.js Apache-2.0, 26.5k, 2026-11-27. PlayCanvas engine MIT, 17.4k, 2026-11-29. JSAmbisonics BSD-3-Clause, 182. geospatial-audio-js MIT, 6 stars |

## What follows for this game

- No maintained library gives Doppler or air-absorption filtering out of the box, so there is nothing to adopt: a
  per-voice `DelayNode` (delay = distance / 343 m/s, eased) is the Web Audio way, and a per-voice lowpass plus
  highpass follows distance. Both are in `present/motor-sound.ts`.
- Voice limiting is already the game's own (`VoicePool`, `VoiceBudget`); no library would replace it.

## Dropped (not verified)

- "Howler spatial exposes `dopplerFactor`" and "pool size 5" (refuted above).
- Cacophony's buses, HRTF and reverb sends: its README names none of them; the answer's source was a search snippet.
- The feature lists of Tone.js, Babylon.js, PlayCanvas, Resonance and Steam Audio beyond licence and activity (the
  answer itself marked them "no direct search result"), and "Howler has no air-absorption filter" (an absence, not
  checked beyond the three files above).
