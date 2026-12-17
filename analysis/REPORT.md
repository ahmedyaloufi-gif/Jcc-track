# JCC Karting track: video and layout analysis

How the replica in `index.html` was derived. **The onboard footage is the authority.** The layout sketch is not to scale. It was used only as a starting shape (corner order and topology). Corner angles, straight lengths, scale, surface, kerbs, walls and bumps all come from eight onboard videos. Everything here can be re-run with the scripts in this folder.

![Generated track map](track_map.png)

## Sources

| Source | What it gave us |
|---|---|
| Official layout outline (`data/official_layout.png`) | The exact shape. It was traced row by row into 110 centreline points (`layout_trace.py`). |
| Onboard 1: night, 360 cam, **1:05.915 fastest lap** (66 s, full lap) | Driving direction, start/finish position, turn timing, bumps, kerbs, walls, markings |
| Onboard 2: night, 360 cam, traffic (35 s) | The same corners seen again, plus the yellow paint and tyre walls |
| Onboard 3: daylight, behind-the-kart view, **competitive mini kart** (34 s, T15 → T8) | Clear daylight look at barriers, kerbs, grid boxes, palms and the skyline. It confirmed the T1–T8 order. Its timing was **not** used for scale, because a mini kart is slower than the rental kart in onboard 1. |
| Onboard 4: night, camera **fixed to the kart**, IAME X30 30 hp (58 s, one full lap ≈ 57.4 s) | Absolute heading (no 360 reframing), a MyChron dash with readable speeds, and a second independent lap for checking timing |
| Onboard 5: **dusk**, camera fixed to an IAME X30 (65 s, one full lap = 51.8 s) | **The reference for corner angles.** Good light means no motion blur, so its heading trace is the cleanest of all. |
| Onboard 6: dusk, pole camera behind a 13 hp kart (71 s) | Daylight look at walls, surface and markings. Its camera only sees nearby walls, so its heading isn't used. |
| Onboard 7: night race, helmet camera (126 s) and Onboard 8: night rental from the pits (50 s) | Traffic, tyre walls, the yellow paint and pit exit, the night look |

## Method

1. **Frame-by-frame yaw.** For every frame (30 fps) the horizontal optical flow of the horizon band (light poles, walls, skyline) is measured (`extract_yaw.py`, Lucas–Kanade, median of about 200 features). Integrated, this gives the kart's turning: + is left, − is right.
2. **Direction.** The yaw signal was correlated against a simulated lap of the traced layout in both directions (`align_video.py`). Anticlockwise gives **r = 0.84**; clockwise gives r = 0.63. The IAME track database also lists the circuit as anticlockwise.
3. **Start/finish.** The best alignment puts the start of the lap video about 48 m before T1, on the top straight. That is where the timing line sits in the replica (s = 0).
4. **Scale (from the footage).** The X30's dash shows about 98 km/h at the end of the main straight and 80–88 km/h on the bottom straight. Integrating dash speed between corner apexes (`footage_scale.py`) gives 186 m from T15 to T1 and 148 m from T2 to T3. That makes the lap **1,115 m**, which the model now uses. Earlier cross-check: the outline has no scale bar. A quasi-steady lap sim of a 390cc rental kart (`lapsim.py`: 23 m/s top speed, 1.35 g lateral, 1.0 g braking) laps a 1.0 km version in about 65 s. That matches 1:05.915 with generic rental-kart grip, so it is a lower bound. One published figure (IAME) says 1,200 m. The footage value sits between the two; treat it as **±7 %** (dash readings ±3 km/h, apex timing ±0.2 s). To change it, set `TARGET_LENGTH` in `build_track.py` and everything rebuilds.
5. **Bumps (`bumps_multi.py`).** Camera pitch jolts (high-passed vertical image motion) were detected in three laps: rental night, X30 night and X30 dusk. Each was mapped to track position, and a bump is kept only where at least two different laps jolt within 10 m of each other. Of 67 jolts, 12 are confirmed. Nine are kerb strikes at apexes (T2, T3 ×2, T5, T6/T7, T8, T10, T12 and T4 exit). Three are surface bumps: a strong one where T15 exits onto the main straight (seen in two laps), a second one 25 m later, and one between T9 and T10. The surface is otherwise flat (reclaimed Corniche land, no visible elevation change).

## Geometry from the footage

The layout sketch is not to scale, so the final centreline comes from the footage (`footage_geometry.py`, run inside `build_track.py`):

1. **Corner angles.** These come from the dusk X30 lap (onboard 5). Its camera is bolted to the kart and it was filmed in good light. The heading trace is integrated between sign changes (`lobe_angles.py`). It closes to 366° on its own, and calibrating it to exactly 360° implies a lens field of view that is right for a GoPro. The night X30 lap gives the same pattern about 25 % smaller, as expected from blur under-reading fast rotation.
2. **Straight lengths.** All 15 corners fall within ±0.25 s of the model in two independent full laps (`timing_check.py`), so straight lengths were kept within ±8 %.
3. **Joint fit.** Every corner group's curvature and every straight's length were solved together so that:
   - corners match the footage (±12 %);
   - straights stay within the timing tolerance;
   - the loop closes;
   - no two sections come within 12 m, centre to centre.

   The solver starts from the sketch shape (valid, no overlaps) and walks the targets to the footage values, so the track can never pass through itself. Result: closure 0.04 m, minimum separation 12.0 m.

| Corner group | Sketch | Footage (dusk X30) | Fitted model |
|---|---|---|---|
| T1+T2 | +169° | +182° | +167° |
| T3 | +190° | +201° | +192° |
| T4 | -244° | -202° | -212° |
| T5+T6 | +95° | +34° | +35° |
| T7+T8 | -133° | -88° | -89° |
| T9+T10 | +152° | +123° | +122° |
| T11 | -65° | -22° | -24° |
| T12+T13 | +256° | +234° | +229° |
| T14 | -165° | -169° | -172° |
| T15 | +61° | +67° | +65° |

What changed compared with the sketch: the lollipop (T4) turns about 210° instead of 245°. The T5–T8 section is a pair of flowing kinks (+35°, −89°) rather than sharp steps. T9/T10 is about 120° instead of 150°, and T11 is a slight kink (−24°). The big corners (T1–T3, T12–T15) were already right in the sketch.

- **Footage-only map (`reconstruct_from_footage.py`, `compare_paths.py`).** Dead reckoning a single night lap reproduces the corner sequence but drifts (12 % closure gap). It's a cross-check, not geometry (`footage_vs_outline.png`).
- **Visual odometry (`visual_odometry.py`).** I tried essential-matrix rotation on the dusk lap. It is not stable without the GoPro lens profile, so it isn't used.

The next step up in accuracy would be a satellite or drone image of the circuit, to pin the remaining ±10 % on corner angles.

## Turn by turn (driving order, from the start/finish line)

`t` is the time in onboard 1 when the kart reaches the apex. "Ref km/h" is the simulated apex speed, scaled to the 1:05.915 lap.

| Turn | Dir | Angle | R min (m) | s apex (m) | Onboard t (s) | Ref km/h | What the footage shows |
|---|---|---|---|---|---|---|---|
| T1 | Left | 84° | 9.2 | 53 | 2.7 | 49 | End of the main straight, race-control building dead ahead, orange sculpture left |
| T2 | Left | 83° | 9.3 | 118 | 6.9 | 49 | Green/white apex kerb, short chute between T1 and T2 |
| T3 | Left | 193° | 11.3 | 300 | 17.3 | 54 | End of the bottom straight (dashed lane lines). Left up a short leg, then a hairpin onto the long diagonal. Yellow paint on entry. |
| T4 | Right | 214° | 9.4 | 411 | 23.6 | 49 | The lollipop, the biggest direction change on the lap. Green/white kerb on the outside at the exit, tyre stacks. |
| T5 | Left | 19° | 25.6 | 483 | 28.1 | 61 | Lollipop exit, kart runs over the yellow track-limit paint |
| T6 | Left | 16° | 24.2 | 516 | 29.9 | 67 | Step up to the inner straight |
| T7 | Right | 35° | 14.2 | 526 | 30.5 | 61 | Flick right, black tyre rows along the wall |
| T8 | Right | 53° | 14.5 | 593 | 34.2 | 62 | Drop into the column, kerb strike |
| T9 | Left | 52° | 17.2 | 632 | 36.3 | 67 | Fast left out of the column |
| T10 | Left | 70° | 9.4 | 706 | 40.2 | 50 | Bottom-right corner, kerb strike |
| T11 | Right | 22° | 24.0 | 738 | 42.3 | 59 | Kink, tyre wall on the right |
| T12 | Left | 138° | 8.5 | 793 | 45.7 | 47 | Hook onto the top-right straight, grid-box ladder on the left |
| T13 | Left | 95° | 6.9 | 865 | 50.4 | 42 | Turn into the V, orange sculpture straight ahead |
| T14 | Right | 173° | 6.2 | 923 | 54.5 | 40 | V hairpin, the slowest corner. Grid-box ladder on the exit. |
| T15 | Left | 67° | 11.7 | 982 | 58.7 | 55 | Onto the main straight over yellow paint and the green kerb |

The two onboards that cover T1–T8 show the same yaw pattern, with peaks within about 1 s of each other after allowing for speed: onboard 1 at 2.6, 6.6, 16.6 and 22.7 s; the mini kart at 7, 8, 16 and 22 s.

## Track furniture (as modelled)

- **Surface:** grey asphalt, 9 m wide, 11 m on the main straight, top-right straight and V exit. Runoff to the barriers is asphalt too.
- **Lines:** white edge lines all round. Dashed lane lines on the bottom straight and main straight. Chequered start/finish line.
- **Kerbs:** flat green/white (Saudi green) kerbs, about 1.3 m wide, on every apex. Exit kerbs on the outside of every corner of 80° or more.
- **Barriers:** New-Jersey concrete blocks painted red and white, about 0.95 m high. Where two sections run side by side, they share a single wall, as in the footage. The outer perimeter has a tall, plain grey concrete wall (about 3 m) behind the blocks, as the dusk footage shows.
- **Tyres:** rows of black tyre stacks in front of the barrier on the outside of every corner, with yellow stacks at the hairpins.
- **Painted:** yellow track-limit blocks (T3 entry, T5, T6, T15). Grid-box ladders on the main straight (right side), the top-right straight and the V exit (left side).
- **Surroundings:** 14 m floodlight poles around the perimeter with palms beside them. Race-control building to the west, orange landmark sculpture to the south-west, paddock trailers, Jeddah skyline lights.

## Known limits

- Absolute scale is about ±7 % (see step 4). Corner angles are about ±10 % (one clean dusk lap, cross-checked against a night lap).
- The 360-camera reframing smooths yaw by about 1.5 s, so turn timings are good to roughly ±0.5 s.
- Kerb lengths, tyre positions and exact barrier distances are inferred rules checked against the footage. They were not surveyed.
