# GTA 6's reflections: are they cheap, and how are they made?

Owner's question, 2026-12-23, out of curiosity; no work follows from it. The Perplexity script failed that day, so every line below was read on the cited page itself. Rockstar has published no description of its renderer, and nobody has published a cost in milliseconds.

## Is the premise right?

Only half. The reflections are kept modest, but no source shows that they are cheap: the game targets 30 fps on every console, and the base consoles and Series S miss it at times.

## Confirmed by Rockstar

- Ray-traced reflections are part of the base picture on the consoles: "Our base presentation makes use of ray-traced reflections and global illumination" (Marc Chambers to Kotaku, quoted by Wccftech, 2026-11-19: <https://wccftech.com/rockstar-ps5-pro-cpu-not-powerful-grand-theft-auto-vi-complex-simulation-60-fps-hopes/>).
- The picture is drawn at 1440p on PS5, Series X and PS5 Pro and at 720p on Series S, then upscaled; 30 fps was the target from early on ("we'd be targeting 30fps on this generation of hardware"; Wccftech Q&A, 2026-11-18: <https://wccftech.com/grand-theft-auto-vi-amd-fsr-4-xbox-series-s-ray-tracing/>).
- What keeps PS5 Pro from more frames is the processor and the simulation, by Rockstar's account (the first link), not the reflections.
- No talk or patent of Rockstar's on these reflections was found.

## Seen by technical analysis

- Trailer, on a base PS5 (Digital Foundry, 2026-08-28: <https://www.digitalfoundry.net/features/gta-6-an-extended-look-analysis-perhaps-the-most-impressive-showcase-weve-ever-seen-in-real-time-rendering>): ray-traced reflections "augmented by selective use of screen-space information for efficiency"; "low internal resolution, blur and ghosting under camera motion", cleaner when the camera rests; household mirrors "still appear to use planar reflections" (the scene drawn a second time).
- Released game (Digital Foundry, 2026-11-24: <https://www.digitalfoundry.net/features/the-big-gta-6-console-comparison-ps5-vs-ps5-pro-xbox-series-x-and-series-s>): the reflections have a "limited resolution and simplified RT scene sometimes looking conspicuous"; they appear sharper on PS5 Pro; PS5 and Series X fall to the mid to upper 20s in heavy scenes, Series S to the mid-teens at worst.
- Released game (Digital Foundry, 2026-11-18: <https://www.digitalfoundry.net/reviews/grand-theft-auto-6-a-landmark-achievement-that-redefines-a-console-generation>): ray-traced on smooth and rough surfaces, with screen-space layering and denoiser noise showing on rough metal at times.
- With the cap off through a glitch, Series X ran at about 30 to 40 fps, 36 on average over the first hour (Digital Foundry, 2026-11-23: <https://www.digitalfoundry.net/features/gta-6s-unlocked-frame-rate-glitch-tested-is-there-a-case-for-40fps>).

## Reported from the game's files, not confirmed

- Reflection quality "Low" on all four consoles; quality of the scene the rays hit: Ultra on PS5 Pro, High on PS5 and Series X, Low on Series S (dataminer Tex2, by way of VideoCardz, 2026-11-29: <https://videocardz.com/newz/gta-vi-console-graphics-settings-revealed-ps5-pro-features-ultra-ray-tracing-bvh-quality>).

## Speculation

- Few rays a pixel, a reduced resolution, a denoiser of their own, simple lighting where a ray lands: one renderer's estimate, which says itself that no frame capture exists (2026-11-28: <https://ben3d.ca/blog/gta-6-graphics-rendering-what-we-know-so-far>).
