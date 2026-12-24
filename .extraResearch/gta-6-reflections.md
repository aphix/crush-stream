# GTA 6's reflections: are they cheap, and how are they made?

Owner's question, 2026-12-23, out of curiosity; no work follows from it. Leads: a search of our own and a Perplexity answer the owner supplied. Every line below was read on the cited page itself, except the posts on X, which were read through a relay, and "Seen in play", which is our own look at the game. Nothing here comes from decompiled or leaked code, and no public source of that kind explains the reflections.

## Is the premise right?

Partly. The reflections are made the cheap way: few rays, a simplified world, simple lighting. What they cost in GTA 6 is unpublished, and the game as a whole is not light: it targets 30 fps on every console and falls below that in heavy scenes, on PS5 Pro only for moments.

The nearest measured figure is another game's. Ubisoft's developers give the whole ray-traced reflection pass of Avatar: Frontiers of Pandora, traced at a quarter of the resolution (GDC 2024, page 62: <https://media.gdcvault.com/gdc2024/Slides/GDC+slide+presentations/Kuenlib_Quentin_Raytracing_In_Snowdrop.pdf>):

| Part | Xbox Series X at 1440p | Xbox Series S at 960p |
|---|---:|---:|
| Search in the picture already drawn | 0.22 ms | 0.20 ms |
| Rays through the world | 0.37 ms | 0.17 ms |
| Lighting what the rays hit | 0.37 ms | 0.27 ms |
| Removing the noise | 1.93 ms | 2.41 ms |
| Whole pass | 2.90 ms | 3.05 ms |

So the rays are the small part and the clean-up is two thirds. At 30 fps a frame has 33.3 ms.

## Confirmed by Rockstar

- Ray-traced reflections are part of the base picture on the consoles: "Our base presentation makes use of ray-traced reflections and global illumination" (Marc Chambers to Kotaku, quoted by Wccftech, 2026-11-19: <https://wccftech.com/rockstar-ps5-pro-cpu-not-powerful-grand-theft-auto-vi-complex-simulation-60-fps-hopes/>).
- The picture is drawn at 1440p on PS5, Series X and PS5 Pro and at 720p on Series S, then upscaled; 30 fps was the target from early on (Wccftech Q&A, 2026-11-18: <https://wccftech.com/grand-theft-auto-vi-amd-fsr-4-xbox-series-s-ray-tracing/>).
- What keeps PS5 Pro from more frames is the processor and the simulation, by Rockstar's account (the first link), not the reflections.
- No talk or patent of Rockstar's on these reflections was found.

## Said by graphics programmers about their own work on the game

Personal accounts, not Rockstar's.

- Mirrors had a programmer of their own, who also wrote a shading model with two highlights for them and worked on the bounce light in support of them (Oguzhan Karakaya, 2026-11-22: <https://x.com/moguzhan_k/status/2124640716781396137>).
- Water had its own shading and its own share of the bounce light, the mirror-like part included (adrien_t, 2026-11-22: <https://x.com/OtarieBambelle/status/2124497116659949741>).

## Seen by technical analysis (Digital Foundry)

- A mix of two methods: rays for most of it, and what is already on the screen where it can be reused (trailer on a base PS5, 2026-08-28: <https://www.digitalfoundry.net/features/gta-6-an-extended-look-analysis-perhaps-the-most-impressive-showcase-weve-ever-seen-in-real-time-rendering>). There too: "low internal resolution, blur and ghosting under camera motion", and household mirrors that "still appear to use planar reflections" (the scene drawn a second time).
- What a ray hits is lit simply: buildings mirrored in the bay carry no shadows, so the reflection is brighter than the building. Things may be left out of the reflected world altogether, which would explain a Ferris wheel without a reflection; they add that they cannot speak to Rockstar's own setup (ten seconds of footage before release, 2026-06-19: <https://www.digitalfoundry.net/features/gta-6-and-the-mystery-of-the-missing-ferris-wheel-reflection>).
- Released game: "limited resolution and simplified RT scene sometimes looking conspicuous"; sharper on PS5 Pro. PS5 and Series X fall to the mid to upper 20s in heavy scenes, Series S to the mid-teens at worst (2026-11-24: <https://www.digitalfoundry.net/features/the-big-gta-6-console-comparison-ps5-vs-ps5-pro-xbox-series-x-and-series-s>).
- Released game: rays on smooth and rough surfaces, with some leftover noise on rough metal (2026-11-18: <https://www.digitalfoundry.net/reviews/grand-theft-auto-6-a-landmark-achievement-that-redefines-a-console-generation>).
- With the cap off through a glitch, Series X ran at about 30 to 40 fps, 36 on average over the first hour (2026-11-23: <https://www.digitalfoundry.net/features/gta-6s-unlocked-frame-rate-glitch-tested-is-there-a-case-for-40fps>).

## Seen in play

The released game on the owner's PS5, 2026-12-23, watched frame by frame through a remote-play stream. Shapes and movement only: the stream's compression hides sharpness, noise and ghosting.

- A bus crossed the door glass of a shop for about a second before any of it was on screen, then drove into view. The glass also showed the awning, the palms and the hedge that stand behind the camera.
- A truck behind the camera showed its white side and red lettering in a black car's side window and again in its door.
- A passing van's phone number was readable, mirrored, in the black paint, and an SUV driving alongside could be followed over door and fender from its nose to its tail.
- With car and camera still, the traffic light mirrored in the roof changed with the real one.
- Not shown: anything in a car's side mirror, and no change was seen on a white car's paint as others passed it.

## Seen by visual-effects artists in the pre-release trailer

Corridor Crew, 2026-09-20, reflections from about 12:00: <https://www.youtube.com/watch?v=ULM2OIj5o0I>. They say themselves that they are not game developers.

- A glass door shows a person who is not on screen, which screen-space reflections cannot do.
- They put the bearable cost down to few rays, noise removal and reuse of the frames before.
- A drinking glass bends the placemat behind it; a vase on the same table does not.
- Their claim that only certain glass objects get ray-traced reflections does not hold for the released game: Digital Foundry's review above finds them on smooth and rough surfaces.

## Reported from the game's files, not confirmed

- Reflection quality "Low" on all four consoles; quality of the scene the rays hit: Ultra on PS5 Pro, High on PS5 and Series X, Low on Series S (dataminer Tex2, by way of VideoCardz, 2026-11-29: <https://videocardz.com/newz/gta-vi-console-graphics-settings-revealed-ps5-pro-features-ultra-ray-tracing-bvh-quality>). Rockstar has not confirmed the table, and the dataminer deleted the posts (<https://retrobroker.com/en-US/us/blog/gta-6-console-datamine-breakdown>).
- A water reflection setting of 512 by 256. That does not show that small targets are enough for reflections: the renderer's estimate below takes it for the clouds' reflection alone.

## Speculation

- Ben Houston's estimate, which says itself that no frame capture exists (2026-11-28: <https://ben3d.ca/blog/gta-6-graphics-rendering-what-we-know-so-far>): "The traced reflections are cheap ones"; 3 to 4 ms of the 33.3 ms for reflections and about 10 ms for all ray tracing, taken from other games' published timings; a denoiser of their own; a ready-made picture of the surroundings where a ray hits nothing. The last is how Red Dead Redemption 2 made most of its reflections (frame study, 2020: <https://imgeself.github.io/posts/2020-06-19-graphics-study-rdr2/>).
