# Example server configurations

Each folder holds ARK's two files, `GameUserSettings.ini` and `Game.ini`, with
every key it sets written out and commented. Start a server on one with:

```sh
bun server/main.ts --config config/boosted-50x --db world.db
```

| Folder | What it is |
| --- | --- |
| `official` | Set as ARK's official servers are: rates at 1, difficulty 5, and no cheats for whoever joins |
| `boosted-10x` | Experience, taming, harvesting, hatching and growing up ten times as fast |
| `boosted-50x` | Fifty times the base rates, with 12.5× experience for basic shelter crafts |
| `dev` | What `bun run dev` reads: raising a creature takes minutes, damage numbers are shown, wild creatures are level 1 to 30, and the menu has the Creative entry |

A test reads every folder here and fails if anything in one is refused, unknown or without
effect (`tests/server/round5.test.ts`). Every setting is in the
[settings reference](../planning/reference/settings.md), which `bun run settings` writes.

## Ankylosaurus mining

Both Anky clubs gather the rest of a rock in one swing. An idle adult facing a rock mines while below half load. These settings apply live under `[ServerSettings]` in `GameUserSettings.ini`.

- `AnkylosaurusOneHitRocks=True` includes every drop from the rock’s remaining health. Set it to `False` to use melee and creature harvest damage.
- `AnkylosaurusMetalHarvestMultiplier=3` triples ore yield after other harvest rates. `AnkylosaurusMetalWeightMultiplier=0.15` makes ore weigh 15% of normal in an Anky bag. Ingots keep their usual weight.
- `AnkylosaurusRockHarvestMultiplier=2` doubles stone, flint, obsidian, crystal and oil. `AnkylosaurusRockWeightMultiplier=0.5` halves their weight.
- `TekAnkyHarvestMultiplier=1.2` and `TekAnkyWeightMultiplier=0.8` multiply the regular Anky rates for all six resources. A Tek Anky gets 3.6 times the usual ore and carries it at 12% weight. Set both to 1 to match a regular Anky.
- `TekAnkySpeedMultiplier=0.8` sets walking and sprinting to 80% of regular Anky speed. `TekAnkyHealth=8000` sets base health before levels and taming bonuses.

## Castoroides wood gathering

Set both rates under `[ServerSettings]` in `GameUserSettings.ini`. Both can change during play.

- `CastoroidesWoodHarvestMultiplier=4` multiplies the wood from each bite after the server's harvest rates. Set it to 1 for ordinary yield. The tree takes the same number of bites either way.
- `CastoroidesWoodWeightMultiplier=0.2` makes wood in the animal's bag weigh one fifth of normal. Use 0 for weightless wood, 0.5 for half weight or 1 for full weight. A change reweighs existing stacks.

## Baryonyx fishing and Yutyrannus roars

These rates change live in `[ServerSettings]` in `GameUserSettings.ini`.

- `BaryonyxSpinCooldown=6` sets seconds between tailspins in water. `BaryonyxStunSeconds=4` roots hostile swimmers up to drag weight 300. Zero leaves the damage alone.
- `BaryonyxFishHealingMultiplier=1` scales the 25 health recovered per fish kill and the 7.5 per raw fish meal or 3.75 per cooked meal.
- `YutyrannusRoarRadius=25` sets the range in metres for up to 30 creatures in sight. The two roars share `YutyrannusRoarCooldown=4` seconds and each costs the mount `YutyrannusRoarStamina=40`.
- `YutyrannusCourageSeconds=20` protects allies from fear. They deal 25% more damage and take 20% less.
- `YutyrannusFearSeconds=6` weakens enemies up to `YutyrannusFearMaxDrag=400`. They deal 30% less damage and take 50% more. Unridden creatures flee. Apex creatures resist fear. `YutyrannusFearImmunity=12` gives another 12 seconds of protection after fear wears off.

Set either roar duration to zero to disable that roar.

## Daeodon healing and manure

The Daeodon reads these live rates from `[ServerSettings]` in `GameUserSettings.ini`.

- `DaeodonHealingRadius=25` sets the range in metres. Each second up to 30 injured allies receive `DaeodonHealingPercent=0.5` percent of their maximum health. Zero disables healing.
- `DaeodonHealingMin=20` and `DaeodonHealingCap=400` bound that amount. Survivors get half the minimum and three quarters of the cap. The healer gets a quarter of the cap.
- `DaeodonHealingStartFood=100` applies once. Each successful pulse spends `DaeodonHealingFoodPerSecond=40` plus `DaeodonHealingFoodPerHP=1` per point restored.
- `DaeodonStimberryFoodCost=25` and `DaeodonStimberryCooldown=5` set the food cost and seconds between hand-fed berries. Each leaves one medium pile.

## Parasaur watch

These settings live under `[ServerSettings]` in `GameUserSettings.ini`. All four can change during play.

- `ParasaurSentryRadius=30` sets the range in metres. A Tek Parasaur senses enemies 1.5 times as far. Zero disables the watch.
- `ParasaurSentryFoodMultiplier=10` makes a Parasaur use food ten times as fast on watch. It stops watching when it runs out of food.
- `ParasaurSentryNoticeSeconds=30` sets the minimum time between warnings from one sentry to online tribe members.
- `ParasaurSentryLogSeconds=300` sets the minimum time between alarms from one sentry in the tribe log. Each tribe logs at most one alarm every 30 seconds.

## Early building experience

In `GameUserSettings.ini` under `[SnarkSettings]`, `EarlyBuildingXPMultiplier` scales
the crafting experience for foundations, walls, ceilings and doors made from
thatch, wood or stone. The default is 1. The 50× preset uses 0.25, so a wooden
foundation gives 37.2 × 50 × 0.25 = 465 XP with `CraftXPMultiplier` at 1.
Changing this setting affects upcoming craft completions, including queued work.
Existing experience, engram costs and other recipes stay unchanged.

## Tuning Sir. EE during play

Put `SirEE.ini` beside the active server's `Game.ini`. The [example](dev/SirEE.ini)
lists the defaults. The server checks for changes every second and logs rejected
lines. Omit a value to use its default. Removing the file restores all defaults.

This example sends a survivor for food below 40% and gives thatch runs a higher
score than other stock runs. A job still needs permission, tools and a valid destination.

```ini
[Numbers]
SeekFoodBelow=0.40

[Jobs]
stock=45
stock-thatch=55
```

Use `[Numbers]` for needs, search distances, crafting batches and retry times.
`[Jobs]` sets scores by job or family. A specific key wins over its family.
`[Expect]` sets replay targets only. In play, `ee why` reports current work and recent failures,
and `ee dinos` the animals he has tamed and those he has seen and wants. `ee bags` tells which
bags on the ground he leaves and why, and `ee skip bag` marks the nearest one as not wanted.

Autopilot runs with the built-in planner. To enable optional Jev advice, set
`SirEEJev=True` under `[SnarkSettings]` in `GameUserSettings.ini` and supply
`OPENROUTER_API_KEY` in the server environment. The default hourly limits are
6,000 requests per server and 600 per survivor.

## Tek power and shields

These defaults go in `GameUserSettings.ini`. The Tek Generator supplies electricity. A shield
emitter has its own health and burns its own Element to sustain the dome.

```ini
[SnarkSettings]
TekGeneratorHealth=10000
TekGeneratorRange=60

[TekShields]
TekShieldGeneratorHealth=10000
TekShieldHealth=500000
TekShieldMinRadius=6
TekShieldMaxRadius=42
MinShieldPlacementDistanceInFoundations=10
TekShieldsPerTribe=6
MaxTekShields=64
ShieldPowerUpTimeInSeconds=300
```

The radius settings use metres. Set `TekShieldMaxRadius=75` for a maximum diameter of
150 m. Servers can allow up to 200 m of radius. At the default spacing, centres may be
exactly 30 m apart. Domes must still clear each other. Idle emitters count towards both
caps. Lowering a cap blocks further placements and leaves existing emitters in place.
