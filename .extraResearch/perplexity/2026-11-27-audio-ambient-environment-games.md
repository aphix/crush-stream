> Question: How do shipped open-world and racing games build the environmental background sound of a city, a racetrack, a dirt track and a demolition derby arena, and how does it change with the listener's place, speed and the time of day? What have their developers documented? Cite sources.

Shipped open-world and racing games generally build environmental sound as a **layered, parameter-driven mix** rather than as one continuous recording. The usual structure is:

- A broad **location bed**—for example, urban traffic and machinery, forest or desert ambience, or a stadium-like crowd.
- **Localized emitters** placed in the world—such as rivers beneath bridges, birds in trees, bells in towers, spectators, signs, barriers, and machinery.
- Vehicle-generated layers for engine, intake, exhaust, transmission, tires, suspension, impacts, gravel, mud, water, and aerodynamic wind.
- Environmental processing—reverb, reflections, occlusion, filtering, and spatial positioning—controlled by the listener’s position, camera, vehicle speed, and surface contact.

Codemasters described *Dirt 5*’s environmental approach as an ambisonic base ambience for broad regions—forests, deserts, cities, and other location types—supplemented by localized emitters around the track.[1][2]

## How the environments are constructed

### City or open-world environment

A city typically begins with a persistent ambience bed containing traffic, distant road noise, HVAC or industrial hum, pedestrians, construction, and other broad activity. Designers then add point or area emitters to make the space legible: a bus stop, market, tunnel, bridge, siren, fountain, or busy intersection.

The *Dirt 5* audio team described a comparable method: a location-based ambisonic foundation plus detailed emitters such as rivers, birds, and church bells.[2] Although *Dirt 5* is a racer rather than a general open-world game, the same architecture scales naturally to a large streaming world: region beds provide continuity while nearby emitters provide specificity.

The listener’s position controls which emitters are audible, their apparent direction, and their level. Distance attenuation, stereo or surround panning, obstruction, and low-pass filtering make a sound seem behind a wall, under a bridge, or farther away. Environmental reflections also matter: Codemasters documented a system that bounces sound from cliffs and walls, including speaker and crowd sound in the reflected processing.[2]

### Racetrack

A conventional racetrack combines:

- The track’s own surface and surroundings.
- Crowd, announcer, loudspeaker, pit-lane, and marshal sounds.
- Distant environmental beds.
- Vehicle and tire sounds that dominate near the player.

Developers often record real vehicles on track so that throttle, load, gear changes, exhaust, tire behavior, and the surrounding space are captured under realistic conditions. Codemasters said most vehicle recordings for its racing games were made on track, and described environmental layers including rolling surfaces, wheel kick-up, skids, material impacts, props, crowds, weather, and ambience.[1]

The listener’s camera location changes the mix. *DiRT Rally* is documented as varying its audio mix according to camera position and the surrounding environment, including stage reverb.[4] Thus an interior camera can emphasize cabin, engine-bay, and transmission sound, while an external camera can expose more tire, wind, crowd, and environmental sound.

### Dirt or off-road track

Dirt tracks need surface-specific layers rather than merely a filtered road sound. Typical components include:

- Tire rolling and sliding on gravel, mud, sand, or wet ground.
- Individual wheel kick-up and particulate.
- Suspension compression and impacts.
- Skids, stones, and body impacts.
- Weather, crowds, wildlife, and regional ambience.

Codemasters listed rolling surfaces, gravel or particulate kick-up, suspension, impacts, crowds, weather, and ambient sound among the recorded or designed elements for its rally and off-road titles.[1][5] Its audio descriptions also emphasize multi-terrain vehicle interaction rather than a single generic tire loop.[1]

A particularly explicit shipped-game example is *Inertial Drift*: road-surface sounds are synthesized per wheel, with each tire responding to the material it contacts; rolling and sliding sounds vary with vehicle speed and that wheel’s slip.[7] This allows one side of a car to be on dirt while another is on pavement or water, producing a changing sound field during cornering.

### Demolition derby arena

A demolition derby arena is best treated as a dense **event-space mix**:

- Continuous crowd and venue ambience.
- Announcer, PA, music, horns, and whistles.
- Engine and tire layers for multiple vehicles.
- Collision, deformation, glass, metal, suspension, and debris events.
- Dust, mud, barriers, and arena-surface sounds.
- Directional reactions from nearby impacts and vehicles.

The available developer material does not document one named demolition-derby title’s complete audio implementation. However, Codemasters’ documented racing layers—crowds, props, weather, material collisions, impacts, and multi-surface vehicle interaction—map directly onto the requirements of an arena-based destruction event.[1] The difference is primarily mix priority and event density: collisions and crowd reactions must be prominent, while distant arena activity can remain as a continuous bed.

## How sound changes with listener position

Position affects both **what is heard** and **how it is processed**:

- Nearby emitters become louder and more directional.
- Distant sounds become quieter and less detailed.
- Walls, barriers, vehicles, and terrain can occlude or filter sounds.
- Tunnels, stadium walls, cliffs, and buildings add reflections and reverb.
- Camera position changes the balance between interior vehicle sound and external environmental sound.

The *DiRT Rally* documentation summarized in available sources specifically connects the mix to camera location and environmental reverb.[4] *Dirt 5*’s developers also described reflection processing from cliffs and walls, showing that the environment is used as an acoustic space rather than merely as a container for sound sources.[2]

## How sound changes with speed

Speed is usually exposed to the audio system as a gameplay parameter. It can control:

- Tire and surface-loop intensity.
- Wind volume and filtering.
- The rate of rhythmic or pulsing effects.
- Doppler-like fly-bys and rapidly passing emitters.
- The balance between engine, tire, and ambience.
- Dust, gravel, and water kick-up intensity.

In *Inertial Drift*, vehicle speed controls both the speed of an audio pulse and dynamic filtering; wind intensity depends on speed and proximity, while each tire’s rolling and sliding sound responds to speed and slip.[7] This is a more detailed model than simply increasing the volume of a tire loop.

At high speed, environmental objects can also produce perceptual “fly-by” effects. Dolby’s developer account for *Inertial Drift* describes interactive signs passing through side surround channels to reinforce speed.[7] In a demolition arena, the analogous treatment would be nearby cars, barriers, debris, and impacts moving rapidly across the listener’s field.

## How sound changes with time of day

Time of day is commonly implemented as a continuous control value sent from the game world to the audio middleware. CRYENGINE’s official Wwise documentation describes sending a 24-hour time value to an audio RTPC named `time_of_day`, then using that parameter to crossfade between day and night ambience.[2]

That allows designers to blend, rather than abruptly switch, layers such as:

- Daytime traffic, birds, activity, and crowd energy.
- Dusk insects, reduced traffic, and changing weather beds.
- Night wind, distant machinery, lighting-related ambience, and quieter surroundings.

In practice, time of day may also alter reverb, emitter activity, traffic density, crowd behavior, and the tonal balance of the mix. The documented Wwise method is a technical example of the broader approach: the game clock drives a parameter, and the middleware crossfades or modulates the appropriate sound layers.[2]

## Overall model

The documented examples point to a common design:

\[
\text{environmental mix}
=
\text{regional bed}
+
\text{localized emitters}
+
\text{vehicle/surface layers}
+
\text{spatial processing}
\]

The regional bed establishes the identity of the city, circuit, dirt landscape, or arena. Emitters provide local detail. Vehicle and surface layers respond to speed, slip, material, and impacts. Spatial processing responds to listener position, camera, obstruction, and reflections. Time-of-day parameters then crossfade the entire ambience system as the world changes from day to night.[1][2][7]

[1] Codemasters Dirt 5 Interview, Part 2: Capturing The Revs And The ... (https://eu.turtlebeach.com/blog/codemasters-dirt-5-interview-part-2-capturing-the-revs-and-the-roars)
[2] CRYENGINE | Documentation - Wwise & Time of Day (https://www.cryengine.com/docs/static/engines/cryengine-5/categories/23756816/pages/44964992)
[3] Heading off-road and into the next-gen with DIRT 5 ... (https://mcvuk.com/business-news/heading-off-road-and-into-the-next-gen-with-dirt-5-and-dolby-atmos/)
[4] Dirt Rally - Wikipedia (https://en.wikipedia.org/wiki/Dirt_Rally)
[5] Dirt 4 - Wikipedia (https://en.wikipedia.org/wiki/Dirt_4)
[6] game-audio-engineer.md - sween/iris-certified-agents - GitHub (https://github.com/sween/iris-certified-agents/blob/intersystems-main/game-development/game-audio-engineer.md)
[7] Dolby Atmos Drifts into Arcade Racing (https://developer.dolby.com/dolby-games/blog/inertial-drift/)
[8] agency-agents./game-development/game-audio-engineer.md at main · tooloca/agency-agents. (https://github.com/tooloca/agency-agents./blob/main/game-development/game-audio-engineer.md)
[9] RevHeadz Sounds Like a Racing Game, but It Isn't (https://in.ign.com/revheadz/62871/feature/revheadz-sounds-like-a-racing-game-but-it-isnt)
[10] Racing Games: A Sound Study (https://web.archive.org/web/20190305170505/http:/www.tracktimeaudio.com/?p=322)
