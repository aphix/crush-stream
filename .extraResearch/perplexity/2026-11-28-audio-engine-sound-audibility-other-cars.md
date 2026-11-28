> Question: In a racing game the player hears their own vehicle's engine and the engines of other vehicles around them. The decision to settle: how loud other vehicles' engines are relative to the player's own and how that changes with distance. What do shipped racing games and published game-audio sources do, with numbers where published? Cite sources.

A defensible shipped-game default is: keep the player’s own engine comparatively stable and prominent, let opponents attenuate with distance using a physically plausible curve, then apply mix-level sidechain/priority rules so nearby rivals remain intelligible without overpowering the player.

## What published sources establish

- **Forza Motorsport** describes validating distant cars “as it would be if it was really that far away,” rather than using a single fixed rival level. Its production mix is checked in a Dolby Atmos 7.1.4 room.[1]
- **Project CARS** used FMOD, while the REV racing-engine system shipped integrated with Wwise; both support parameter-driven engine synthesis and live tuning rather than merely playing one loop at a fixed volume.[2]
- FMOD’s documented 3D model starts attenuation at the source’s minimum distance; by default, every doubling of that distance halves volume—approximately **−6 dB per doubling**. Maximum distance only ends the attenuation range; it does not determine the roll-off rate.[7]
- FMOD’s practical workflow defines a **minimum distance** where attenuation begins and a **maximum distance** where it stops.[5]
- Wwise attenuation presets can vary not only volume but also filtering and spread with distance, allowing a distant opponent to become quieter, less bright, and less spatially wide.[5]
- Unreal similarly supports custom distance curves, distance-dependent filtering, listener orientation, and reverb sends, illustrating the common production approach: distance affects more than gain.[6]

## A useful game-mix specification

Treat the player and opponents as different mix classes:

| Source | Suggested starting point | Rationale |
|---|---:|---|
| Player engine at cockpit/listener | 0 dB reference | The player needs a stable driving reference. |
| Closest opponent | −3 to −6 dB relative to player | Clearly audible, but normally subordinate to the player. |
| Opponent at twice the distance where attenuation begins | About −6 dB additional | Matches FMOD’s documented default inverse-distance behavior.[7] |
| Opponent at four times that distance | About −12 dB additional | Two doublings under the same model.[7] |
| Far-field opponents | −18 to −30 dB, then virtualize/cull | Retain race awareness without filling the mix with indistinct engines. |

Those values should be treated as **starting points, not published Forza or Project CARS constants**. The sources identify the production methods and FMOD’s default roll-off, but do not publish a complete shipped-game table of player-versus-opponent decibel offsets.

## Recommended implementation

1. **Use a reference distance rather than raw world distance.**  
   Set the opponent’s minimum distance to the radius at which it should sound full—often near the player’s immediate vicinity—and tune the maximum distance to the point at which the opponent should disappear or become insignificant. FMOD explicitly separates these two roles.[5][7]

2. **Start with inverse-distance attenuation.**  
   Use approximately −6 dB per distance doubling as the baseline because it is FMOD’s default documented behavior.[7] If opponents vanish too quickly, flatten the curve; if the race sounds crowded, steepen it or reduce the opponent bus.

3. **Make the player engine less distance-sensitive.**  
   The player’s engine is attached to the listener/vehicle and should generally be mixed through a separate bus with a narrower gain range. Otherwise camera position, head movement, or cockpit geometry can make the primary driving cue unstable.

4. **Add distance-dependent filtering.**  
   Reduce high frequencies as opponents recede. Wwise and Unreal both support distance-driven filtering, and Wwise can combine it with volume and spread changes.[5][6] A practical initial test is a progressively darker sound beyond the first few car lengths, while avoiding so much filtering that nearby opponents lose identity.

5. **Use priority and ducking, not only attenuation.**  
   When several opponents are close, select or emphasize the nearest few and reduce the rest modestly. For example, keep the nearest opponent near −3 to −6 dB, place the next several progressively lower, and apply a shared opponent-bus ceiling. This reflects production mix practice better than allowing every source to sum independently.

6. **Tune by race context.**  
   Validate at starts, pack racing, overtakes, and sparse sections of track. Forza’s published workflow specifically emphasizes checking how a car sounds at distance and performing a final multichannel mix validation.[1]

The central decision, therefore, is not “make every opponent X dB quieter.” Use a stable player reference, begin opponent attenuation around a chosen near-field radius, start at roughly **−6 dB per distance doubling**, and supplement gain reduction with filtering, spread, prioritization, and a controlled opponent bus.

[1] In the Garage: Discord AMA on Car Audio (https://forza.net/news/in-the-garage-audio-discord-ama)
[2] Vehicle Engine design – Project CARS, Forza Motorsport 5 and REV (https://designingsound.org/2014/08/11/vehicle-engine-design-project-cars-forza-motorsport-5-and-rev/)
[3] 以REV2为基础制作赛车引擎声 (https://www.audiokinetic.com/en/blog/make-racing-engine-sound-based-on-rev2/)
[4] Game Audio - Tales of A Technical Sound Designer ... (https://www.scribd.com/document/489629776/Game-Audio-Tales-of-a-Technical-Sound-Designer-Volume-02)
[5] Differences between FMOD & Wwise: Part 2 — Javier Zúmer (https://javierzumer.com/blog/2022/7/30/differences-between-fmod-amp-wwise-part-2)
[6] Audio Engine Overview in Unreal Engine (https://dev.epicgames.com/documentation/unreal-engine/audio-engine-overview-in-unreal-engine)
[7] 5. Core API Spatializing Sounds (https://fmod.com/docs/2.03/api/spatializing-sounds-in-the-core-api.html)
[8] AudioStreamPlayer3D - Godot Docs (https://docs.godotengine.org/en/stable/classes/class_audiostreamplayer3d.html)
[9] Blog — Javier Zúmer - Game Audio (https://javierzumer.com/blog?year=2022)
[10] Blog - Javier Zúmer - Sound Design (https://javierzumer.com/blog/category/Technical)
