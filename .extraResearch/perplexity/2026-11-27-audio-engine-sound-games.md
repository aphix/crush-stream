> Question: How do shipped driving games produce engine sounds that players describe as powerful and convincing across the whole rev range, under load and off throttle, and from inside and outside the car, and what have their developers documented about it? Cite sources.

Shipped driving games generally achieve convincing engine audio by combining **carefully recorded source material** with a real-time system driven by vehicle physics—not by playing one recording faster or slower across the entire rev range.

## How the systems work

- **Record the car under real operating conditions.** Developers capture full-throttle acceleration, off-throttle deceleration, steady-speed/load runs, gear changes, launches, throttle blips, and engine braking. Codemasters described this as a typical *DiRT 5* recording plan.[5]
- **Record under load, not only on a dynamometer.** For *DiRT Rally*, Codemasters emphasized recording cars on an airfield or track while changing gears, because that captures the changing load that gives an engine its distinctive character.[1] The same principle was documented for *DiRT 4*, whose team recorded on-track to obtain proper on- and off-throttle behavior across the rev range.[10]
- **Use separate load states.** A common design is to use on-load, off-load, and steady-load loops, then crossfade or blend them according to engine RPM and throttle/load. This preserves the difference between accelerating, cruising, and lifting off.[2]
- **Drive audio with physics parameters.** Forza’s documented system uses numerous inputs, including separate RPM values for engine, turbo, supercharger, and transmission; throttle position; engine load; torque; boost pressure; clutch position; and gear selection.[4] These parameters control layered sounds rather than a single undifferentiated engine sample.
- **Layer mechanical subsystems.** Convincing output normally combines engine combustion with intake, exhaust, turbo/supercharger, transmission, drivetrain, gear-shift, and mechanical sounds. Project CARS and Forza were described as using multi-layered sonic models parameterized by RPM, load, and physical events.[4]
- **Use real-time processing and automation.** Designers may alter loop volume, filtering, pitch, distortion, and blend amounts in response to throttle and RPM. A documented implementation approach uses real-time DSP and volume automation on on-throttle loops based on game throttle.[3]
- **Separate perspectives.** Interior and exterior sounds are commonly recorded separately, or exterior sources are passed through cockpit-oriented reverberation and filtering. Interior recordings retain the acoustic character of the cabin and chassis.[2][3]
- **Mix sources according to camera position.** The rear/exterior perspective emphasizes exhaust, while hood or bumper views can emphasize intake and engine noise, with exhaust still present.[3] This explains why the same car can sound substantially different from chase, cockpit, and trackside views.
- **Keep audio RPM synchronized with simulation RPM.** Developers identify matching—or at least convincingly tracking—the game’s physical engine speed as a core goal. Throttle/load response must also distinguish acceleration from deceleration.[3]

## Why it sounds “powerful”

The impression of power does not come solely from loudness or pitch. It comes from the coordinated behavior of:

- rising RPM;
- increasing load and torque;
- richer intake and exhaust energy;
- turbo or supercharger response;
- drivetrain and transmission vibration;
- gear changes and engine braking;
- cabin resonance versus open-air exhaust projection.

Codemasters has described the desired result as audio that responds to every throttle movement from idle to peak revs and reacts to gear shifts, traction changes, and off-load deceleration.[6] In practice, the realism comes from making those elements change together at the same moments as the vehicle physics.

The developer documentation therefore points to a consistent formula: **track-recorded, load-specific material; layered subsystem sounds; physics-controlled blending and DSP; and distinct interior/exterior perspective mixes.** That combination produces a believable engine across the whole rev range, under acceleration, during lift-off, and from different camera positions.[2][3][4][5]

[1] DiRT Rally 10 years later: From unpaid bills to driving thrills, Game Director Paul Coleman explains how this humble rally sim saved Codemasters (https://traxion.gg/dirt-rally-10-years-later/)
[2] Capturing Engine Sounds for Games (https://www.gamedeveloper.com/audio/capturing-engine-sounds-for-games)
[3] Integrating Interactive Car Engine Sounds in Games (https://www.boomlibrary.com/blog/the-car-engine-sound-primer-mike-caviezel/)
[4] Vehicle Engine design – Project CARS, Forza Motorsport 5 and REV (https://designingsound.org/2014/08/11/vehicle-engine-design-project-cars-forza-motorsport-5-and-rev/)
[5] Codemasters Dirt 5 Interview, Part 2: Capturing The Revs And The ... (https://eu.turtlebeach.com/blog/codemasters-dirt-5-interview-part-2-capturing-the-revs-and-the-roars)
[6] Rycote interviews Senior Sound Designer at Codemasters Software (https://web.archive.org/web/20191117221207/https:/rycote.com/rycote-interviews-senior-sound-designer-at-codemasters-software/)
[7] How Audio Engineers Record And Develop Engine Noises In Car Games (https://www.carthrottle.com/news/how-audio-engineers-record-and-develop-engine-noises-car-games)
[8] Chris Jojo: Sound Design Insights | Sennheiser (https://www.sennheiser.com/en-cn/stories/pro-talk/chris-jojo)
[9] Why is it so hard to make good engine sounds? (https://steamcommunity.com/app/228380/discussions/0/1696049513783631414/)
[10] Dirt 4 - Wikipedia (https://en.wikipedia.org/wiki/Dirt_4)
