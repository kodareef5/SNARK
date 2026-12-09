# Griffin: rig and clips

The griffin is the owner's kit: a rigged, animated model with 33 clips, kept in its own shape and motion. This page
holds the rig's measures and how each clip was made. The plan is
[planning/workstreams/griffin.md](../../../../../../planning/workstreams/griffin.md). The skin (unwrap, atlas, levels)
is the skin lane's, and its notes are `ref/README.md`.

## Building it

```sh
bun run art -- core:griffin --no-sheet     # Blender, conversion and the check: about 35 seconds
bun run art -- core:griffin --repack       # after a change to feet, gaits or ragdoll in rig-spec.ts: no Blender
```

The build needs `source.glb`, the kit's `griffin-animated.glb` (sha256 `943bfe53…b2d8`, checked by `import.py`), and
until the skin lane's atlas lands the three pictures in `kit/`, made from it by `ref/kit_maps.py`.

The build runs these scripts in Blender, in one session:

- `import.py` opens the GLB, scales it, renames the bones, rounds each clip to whole ticks, takes the root's travel
  off and names the clips. Its `hand_over(body)` is the skin lane's hook: with a `mesh.py` in the folder it calls
  `mesh.skin(body)` and draws what that returns. Without one it welds the kit's mesh and cuts it to 42,000 triangles.
- `gaits.py` lengthens the steps of the walk and the run.
- `clips.py` keys the clips the kit lacks and fits three of the kit's to the game.
- `rig.py` holds the names and helpers the three share.

After a build that changes the skin or the bones, run `bun assets/source/core/creatures/griffin/ref/zones.ts` and
build again. `bun tools/griffin/measure.ts` prints what the clip tests hold. `ref/settle.ts` times the ragdoll.

## Size

The kit stands 2.72 m at the chest joint. The game's griffin is 0.8 of it (`import.py` `SCALE`). Standing in its idle:

| | Metres |
| --- | ---: |
| Top of the back, at the loin | 2.2 |
| Top of the neck's ruff | 3.4 |
| Eye | 3.45 |
| Top of the head, and of the crest | 3.96, 4.23 |
| Beak tip, ahead of the middle | 1.88 |
| Rump, behind the middle | 1.95 |
| Tail's tuft, behind the middle | 3.67 |
| Width at the ruff, and across the folded wings | 1.7, 2.7 |
| Wingspan spread | 8.2 |

A survivor was drawn astride it at 0.8 and at 1.0 by the game's rider code (`bun tools/griffin/rider.ts`). At 0.8 the
rider is already small on it: the ruff is 1.7 m across where the legs go. At 1.0 the rider reads as a child on a
draft horse. It is built at 0.8.

## Bones

The kit has 119 bones. The game's rig has 118: the kit's `Root` holds no skin and only carried the body's travel, so
`rig-spec.ts` drops it and the pelvis is the root. Every other bone is kept under a game name (`import.py`
`bone_name`):

- `pelvis`, `loin`, `chest`, `withers`, `neck_1` to `neck_3`, `skull`, `jaw`, `ribs_l/r`, `haunch_l/r`.
- Hind leg: `hind_thigh`, `hind_tibia`, `hind_hock`, `hind_paw`. Fore leg: `fore_scapula`, `fore_radius`,
  `fore_pastern`, `fore_palm`, each with `_l` or `_r`.
- Four talons a fore foot, two bones each: `talon_hallux_1_l`, `talon_hallux_2_l`, then `inner`, `middle`, `outer`.
- `tail_1` to `tail_10`.
- A wing is seven spars, `wing_1_spar_l` to `wing_7_spar_l`. Spars 2 to 7 each carry four feather bones:
  `wing_3_coverts_fore_l`, `wing_3_coverts_aft_l`, `wing_3_leading_l`, `wing_3_trailing_l`. 31 bones a wing.
- `carry`, the kit's carry bone under the chest, which holds no skin and moves with what it carries.

The engine finds the spine, the neck, the head, the jaw, the ten tail bones and the four legs by these names, and
plants each foot by its two bones above it (`shared/anim/rig-sections.ts`).

**The wings fold by sliding.** The feather bones travel along the spars, up to 2.1 m, in every clip. So the rig keeps
joint travel (`jointMotion`), as the Carbonemys does for its shell. 65 bones slide in each clip.

**No bone is dropped.** Four of them move almost no skin (`wing_2_leading` and `wing_2_trailing`, each side: under
ten vertices' worth of weight in 186,125). The rest of the feather bones shape the folded wing. The engine has one
rig a creature, not one a level, so a far level cannot drop them.

**Pose cost** (`bun tools/griffin/pose-cost.ts`, a clip sampled between two ticks and the skeleton solved, on this Mac):

| | Bones | Microseconds a body a frame |
| --- | ---: | ---: |
| Griffin | 118 | 1.45 |
| Pteranodon | 42 | 0.47 |
| Rex | 25 | 0.28 |

That is 12 nanoseconds a bone for all three. Sliding joints take the solver's longer path, which adds about a tenth.
Twenty griffins in view cost 0.03 ms a frame.

## Clips

The kit was keyed at 24 frames a second. Read at the game's 30, half its clips end between ticks, so each is stretched
to whole ticks: at most 1.8% (the gallop, 27.5 to 28). Every kit loop closes exactly, and every kit clip that starts
standing starts and ends on the idle's first frame.

The kit's Blender library (`griffin-library.blend`) holds the same 33 griffin actions and no more. It adds eleven
camera and prop actions for its reel, a sheep, three film scenes and four optional foot IK controls.

| Kit clip | Game clip | Ticks | Notes |
| --- | --- | ---: | --- |
| Idle.Breathe | `idle` | 120 loop | |
| Idle.HeadTilt, Scent, Sentry, Mantle, Tail.Sway | `idle_tilt`, `idle_scent`, `idle_sentry`, `idle_mantle`, `idle_sway` | 105, 110, 140, 120, 110 | Loops in the kit that hold the head and tail off the idle's own. Each is eased from the idle's first frame over 16 ticks and back over 18, so it plays as a turn of the idle. |
| Groom.Preen.L, R | `idle_preen_l`, `idle_preen_r` | 103 | |
| Ground.Trot | `walk` | 35 loop | Stride 2.03 m in the kit, 2.54 m here. |
| Ground.Gallop | `run` | 28 loop | Stride 3.51 m in the kit, 4.74 m here. |
| Ground.Walk | `amble` | 48 loop | Stride 1.56 m. |
| Ground.Stalk, Strut | `stalk`, `strut` | 73, 55 loop | Strides 1.31 m and 1.64 m. |
| Attack.Beak.Mid | `attack` | 23 | The whole strike at 2.4 times its speed. The beak is farthest out on tick 11. |
| Attack.Beak.High, Mid, Low | `beak_high`, `beak_mid`, `beak_low` | 55 | The strike is at its farthest on tick 23 to 28. |
| Attack.Foretalon.L, R | `talon_l`, `talon_r` | 55 | The foot is highest and farthest on tick 26. |
| Attack.Pounce | `pounce` | 69 | The root's hop, 0.66 m up at tick 30, is taken off. |
| Air.Takeoff | `take_off` | 80 | The root's travel is taken off: 6.74 m forward and 1.76 m up. The last hind paw leaves the ground after tick 35. It ends on `fly`'s first frame. |
| Air.Hover | `hover` | 45 loop | |
| Air.Wingbeat | `fly` | 40 loop | Starts just before the top of the stroke. |
| Air.Glide | `glide` | 80 loop | |
| Air.Stoop | `dive` | 73 loop | |
| Air.Land | `alight` | 83 | The root's travel is taken off: from 1.6 m up, 1.44 m forward. It touches down at tick 46. |
| Air.Land, from tick 46 | `land` | 37 | The touchdown. The root goes on 0.2 m over the planted feet: that stays, measured back from its end. |
| Attack.Rake | `attack_air` | 50 | |
| Air.Bank.L, R | `bank_l`, `bank_r` | 60 loop | |
| Air.Strafe.L, R | `strafe_l`, `strafe_r` | 90 loop | The root's travel is taken off: 2.56 m to the side. Each starts and ends in the hover's pose. |
| Carry.Seize | `grab` | 65 | The kit binds its load to `carry` at tick 40. |
| Carry.LoadedFlight | `carry` | 48 loop | |
| Carry.Release | `release` | 55 | The kit lets go at tick 21. |

### Gaits

The kit plays its gaits in place and holds each planted foot to a line. At the game's size they cover little ground a
turn, so at their own rates they are slow:

| Kit gait | Stride | Ticks | Speed the stride implies |
| --- | ---: | ---: | ---: |
| Walk | 1.56 m | 48 | 0.98 m/s |
| Trot | 2.03 m | 35 | 1.74 m/s |
| Gallop | 3.51 m | 28 | 3.76 m/s |

The game moves the griffin at ARK's speeds, 3.0 m/s walking and 7.5 m/s sprinting (10.2 tamed). A survivor walks at
4.5. Clips play by distance, so at those speeds the kit's walk would turn over 1.9 times a second and its gallop 2.1.
Two things were chosen:

- **The game's `walk` is the kit's trot.** A body with its hips 1.9 m up goes from a walk to a trot at about 3 m/s.
  The kit's walk is kept as `amble`.
- **The steps are longer** (`gaits.py`): the trot's by a quarter and the gallop's by 0.35. Each foot's path is
  stretched fore and aft and leg IK reaches for it. The fore feet were nearly straight at their farthest forward, so
  they stroke farther back instead; the hind feet reach farther forward. Height, timing and the body's motion stay
  the kit's.

The walk turns over 1.2 times a second at 3 m/s and the run 1.6 times at 7.5 m/s. Played at the stride, a planted
sole slides under 7 mm in the walk and the run (`bun tools/griffin/measure.ts`).

### Keyed clips

`clips.py` keys these on the rig. Each starts from one of the kit's poses and turns bones from there. A wing is never
keyed bone by bone: its pose is taken from a frame of a kit clip that opens or beats it. A standing foot is held on
its mark by leg IK while the body moves over it. Lying down, each part is lowered until its skin meets the ground.

| Clip | Ticks | What it does |
| --- | ---: | --- |
| `startled` | 34 | The head goes up and back in four ticks and looks left, the body sinks onto its haunches, the wings come half open a third of a second behind, the tail is thrown up. |
| `call` | 54 | It draws back, throws the head up and forward with the beak open 30 degrees, mantles, and settles. |
| `turn` | 36 | A quarter turn's worth: the head leads, each foot steps once, the tail comes round late. It ends where it starts. The client plants the legs itself, so it shows the head, wings and tail. |
| `flinch` | 17 | A layer: the head, chest, wings and tail recoil in three ticks and come back past rest once. |
| `torpor_in` | 62 | The fore legs give, then the hind, and it rolls onto its left side. The left wing spreads flat behind its back as the body goes over; the neck and tail stretch out. |
| `torpor_idle` | 96 loop | It lies breathing. |
| `torpor_eat` | 44 | A layer over the lying loop: the head lifts a little and swallows twice. |
| `torpor_out` | 82 | The head lifts and looks about, it rolls onto its chest, gathers a fifth of a second, pushes up and stands, then shakes its wings out. |
| `death` | 58 | The head is thrown back and the right wing flies open, then it goes down as it does knocked out. It is limp from tick 44. |
| `swim`, `swim_idle` | 40, 84 loop | The body level, the head up, the four legs paddling, the tail trailing. |
| `fall` | 40 loop | The kit's flare before touchdown, held, the wings beating short. |
| `fly_fast` | 26 loop | The kit's wingbeat at 1.5 times its rate, the neck lower and the legs trailing. |

The game fades a one-shot from what plays and back over six ticks, so every standing clip starts and ends on the
idle's first frame, as the kit's own strikes do.

## Sockets

Each is an offset on a bone (`sockets.ts`). Where they are on the standing griffin, in metres (x to its left, up,
forward):

| Socket | Bone | At |
| --- | --- | --- |
| `head` | skull | 0, 3.50, 1.50 |
| `mouth` | jaw | 0, 3.38, 1.80 |
| `beak_tip` | skull | 0, 3.30, 1.88 |
| `overhead` | chest | 0, 4.20, 0.60 |
| `vent` | pelvis | 0, 1.50, -1.72 |
| `carry` | carry | 0, 0, 1.06 |
| `seat` | chest | 0, 2.93, 0.16 |
| `seat_2` | chest | 0, 2.30, -0.78 |
| `grip_l`, `knee_l`, `rest_l`, `sole_l` | chest | the rider's hands in the ruff, knees, ankles and soles |
| `fore_sole_l/r`, `hind_sole_l/r` | palm, paw | under each foot, on the ground |

**The seats.** The rider sits on the back of the neck's ruff, ahead of the wing roots, knees forward into the
feathers. A passenger sits in the hollow between the wing roots. `ref/rider.json` holds both seats and the rider's
contacts as offsets on the chest.

- The seat rides the chest, not the neck. The skin under it is the neck's, and shifts under the rider by up to
  19 cm in a strike and 30 cm as it preens. On the neck the rider would lean 30 degrees standing and 64 in the run.
- The wings stay clear of the rider's trunk by 57 cm or more in every ground clip, the mantle included, and of the
  passenger's by 28 cm.
- The ruff is 1.7 m across where the rider's legs go, so the legs are in the feathers to the knee.

## Feet, hit capsules and ragdoll

It stands on its two palms and two paws. On a slope the body tilts by up to 35 degrees and each leg reaches for the
ground under its sole by the two bones above the foot (`ground` in `rig-spec.ts`). Turning on the spot, the client
plants the same legs.

`ref/zones.ts` fits 40 capsules to the built skin and writes `ref/zones.json`. The fore legs are the hand zones and
the wings the arm zones, so the species can give the wings a share of their own. A wing's capsules lie along spars 2
to 6 and hold the spars' own skin: a shot through the feathers passes.

The ragdoll's bodies are the pelvis, the chest, the skull, the tail's middle, each wing at its second spar, each
fore leg at the radius and each hind leg at the tibia. Fifteen more capsules ride them as contacts. It goes limp at
tick 44 of the death, lying. Each limit is well past what the death clip bends the joint: a joint that goes limp at
its limit is pushed back, and the body jumps. On the test's slope it sleeps within 1.9 to 3.1 s from six headings.

## Rough, and left

- The neck's capsules are fitted to the ruff's feathers: spheres up to 0.86 m across. The thigh's capsule is stated,
  because the thigh bone moves almost no skin of its own.
- `torpor_in` and `torpor_out` share one way of going over, run both ways. The kit's clips have more life.
- The swim is a paddle on the standing pose. It has not been seen in water.
- The rider's legs are inside the ruff. A rider's own clip for this seat would sit better than the plain riding pose.
- For flight (stage 4): no `barrel_roll`, `torpor_fall` or `death_air`. The take-off, alighting, strafes and pounce
  are in place, and the travel each had is in the table above for the server to give back.
