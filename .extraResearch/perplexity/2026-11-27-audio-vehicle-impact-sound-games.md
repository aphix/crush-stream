> Question: A browser car-crash game has about 20 cars colliding with each other and with metal, glass, concrete, wood, hay, rubber and many ground surfaces. How do shipped vehicle and destruction games produce impact, crush and scrape sounds that read as dense and varied across materials and crash sizes, and what has been measured or documented by their developers? Cite sources.

Shipped vehicle and destruction games generally do **not** synthesize one “crash sound.” They build a physics-driven, layered system: runtime collision data selects and scales short impact, deformation, fracture, debris, scrape, resonance, and aftermath sounds according to contact materials, object properties, and the listener’s context.

## Core architecture

- **Physics supplies audio parameters.** Collision systems can expose contacting bodies, relative velocity, mass, collision count, contact location, impulse or force, and material IDs. *Red Faction: Guerrilla*’s destruction audio was explicitly built on top of the engineering physics simulation, which calculated object-to-object collisions, velocity, mass, and material type at runtime.[2][4]
- **Events are categorized by physical behavior**, not merely by “crash”: impact, dent or crush, break, shatter, scrape, rolling, debris, structural settling, and mechanical aftermath. A crash therefore becomes a timed sequence of many smaller events rather than a single loud sample.[3][9]
- **Assets are selected by material pair and component.** A metal body panel hitting concrete, a tire touching asphalt, glass breaking, and a muffler scraping the road can each use different families. BeamNG documented that even two metal parts—such as a muffler and wheel rim—produce different scrape character against the same asphalt.[1]
- **The system uses parameterized variation.** Playback can vary volume, pitch, filtering, sample choice, layering, and loop behavior using force, speed, object size, mass, material, and collision count. Documented destruction-audio guidance specifically identifies object size, weight, velocity, number of collisions, and material type as scaling inputs.[2]
- **Scrapes are continuous systems.** Rather than triggering isolated hits, a scrape can use a loop or granular stream whose intensity and timbre change with scrape force, speed, the scraping object, and the surface. BeamNG lists size, material, scrape force, speed, distance, and environment—including tunnel versus open field—as real-time modulation variables.[1]
- **Breakage and debris add density.** A major collision may trigger several layers: the primary impact, metal flex or crush, glass fracture, pieces striking the ground, secondary contacts, and structural resonance or settling. Separately addressable elements are useful because physics engines generate individual events such as door contact, panel deformation, windshield fracture, and debris scatter.[3]
- **Concurrency and prioritization prevent overload.** In a 20-car pileup, every contact should not receive equal prominence. Practical systems limit simultaneous voices, prioritize high-impulse or near-camera contacts, merge repeated low-energy events into beds, and use distance, occlusion, interior/exterior perspective, and environment reverberation to determine what remains audible. The documented systems emphasize that physics can output “tremendous” amounts of data, making an abstraction layer and event filtering essential.[2][4]

## How variation reads as believable

| Physical input | Audible result |
|---|---|
| Higher impulse, speed, or mass | Louder, denser, lower and more forceful impact |
| Small contact or low impulse | Short tick, tap, rattle, or light panel hit |
| Metal deformation | Crunch, flex, ringing, resonance, and settling |
| Glass fracture | Bright transient, crackle, shatter, and scattered fragments |
| Rubber or tire contact | Duller thump, squeal, scrub, or rolling noise |
| Concrete, asphalt, gravel, dirt, or other ground | Different scrape spectra, roughness, and debris tails |
| Sustained relative motion | Scrape loop or granular friction whose intensity follows speed and force |
| Multiple contacts | Layered transients and debris, with voice limits and prioritization |
| Tunnel or enclosed space | More reflected energy and longer reverberant tail |
| Exterior versus interior listener | Different filtering, balance, and perceived impact severity |

The key design principle is **structured variation**, not randomness alone: a small number of well-recorded or designed assets are transformed and combined according to physical inputs. This avoids the repetitive “same crash sample” effect while preserving a causal relationship between what the player sees and hears.

## What developers have publicly documented

- **BeamNG:** Its scrape system changes sound in real time according to the scraped part, surface, object size and material, force, speed, distance, and environment. It specifically distinguishes different vehicle parts even when both are metal.[1]
- **Red Faction: Guerrilla:** Developer accounts describe destruction audio driven by the physics simulation, with runtime data including collisions, velocity, mass, and material type. The documented design discusses scaling assets by collision count, object size, object weight, speed, and material.[2][4]
- **Teardown:** Its engine uses seven broad material categories—wood, metal, glass, plastic, masonry, foliage, and dirt. Its sound design used hit and break sounds in three sizes with multiple variations, and explicitly adapted metal and glass categories for vehicle crashes.[6]
- **Commercial production practice:** Vehicle-crash libraries intended for physics-driven systems are organized into granular elements—glass, metal panels, structural resonance, plastic, rubber, environmental contacts, and mechanical details—rather than only premixed crashes. One documented toolkit contains hundreds of addressable elements and thousands of sounds, with separate exterior/interior versions for events such as head-on collisions, rollovers, roof crushes, and scrapes.[3][5][7]

For a browser game with about 20 vehicles, a robust implementation would therefore use a **small event vocabulary plus material-pair routing, impulse-based scaling, continuous scrape loops, debris and settling layers, voice management, and distance/occlusion mixing**. The apparent density comes from many causally timed micro-events, while the apparent variety comes from material/component-specific assets and parameterized transformations—not from needing a unique prerecorded sound for every possible crash.

[1] Scrape Audio System - Behind the Scenes | BeamNG (https://www.beamng.com/threads/scrape-audio-system-behind-the-scenes.62661/)
[2] Game Audio - Tales of A Technical Sound Designer Volume 01 (https://www.scribd.com/document/489629768/Game-Audio-Tales-of-a-Technical-Sound-Designer-Volume-01)
[3] Road Rage | Sound Effects Library | asoundeffect.com (https://www.asoundeffect.com/sound-library/road-rage/)
[4] Audio Implementation Greats #6: Physics Audio [Part 1] (https://designingsound.org/2010/04/01/audio-implementation-greats-6-physics-audio-part-1/)
[5] BOOM Library Launches ROAD RAGE Vehicle Crash And Damage ... (https://www.production-expert.com/production-expert-1/boom-library-launches-road-rage-vehicle-crash-and-damage-sound-effects-library)
[6] Teardown | Holmquist Tonalitet (https://www.tonalitet.com/project/teardown/)
[7] Designing ROAD RAGE From the Inside Out (https://www.boomlibrary.com/blog/designing-road-rage-from-the-inside-out/)
[8] Car Crash Sound Effects: Impact, Glass, Metal Crunch SFX (https://www.media.io/audio-effects/car-crash-sound-effects.html)
[9] Car Crash Sound: Layers, Safe Foley, and Mix | Sonilo (https://sonilo.com/ai-music/car-crash-sound-guide)
[10] Game Sound Design Guide | PDF | Pitch (Music) | Physical Sciences (https://www.scribd.com/doc/219345597/Game-Sounds-Physics)
