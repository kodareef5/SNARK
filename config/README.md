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

## Castoroides wood gathering

Set both rates under `[ServerSettings]` in `GameUserSettings.ini`. Both can change during play.

- `CastoroidesWoodHarvestMultiplier=4` multiplies the wood from each bite after the server's harvest rates. Set it to 1 for ordinary yield. The tree takes the same number of bites either way.
- `CastoroidesWoodWeightMultiplier=0.2` makes wood in the animal's bag weigh one fifth of normal. Use 0 for weightless wood, 0.5 for half weight or 1 for full weight. A change reweighs existing stacks.

## Daeodon healing and manure

The Daeodon reads these live rates from `[ServerSettings]` in `GameUserSettings.ini`.

- `DaeodonHealingRadius=25` sets the range in metres. Each second up to 30 injured allies receive `DaeodonHealingPercent=0.5` percent of their maximum health. Zero disables healing.
- `DaeodonHealingMin=20` and `DaeodonHealingCap=400` bound that amount. Survivors get half the minimum and three quarters of the cap. The healer gets a quarter of the cap.
- `DaeodonHealingStartFood=100` applies once. Each successful pulse spends `DaeodonHealingFoodPerSecond=40` plus `DaeodonHealingFoodPerHP=1` per point restored.
- `DaeodonStimberryFoodCost=25` and `DaeodonStimberryCooldown=5` set the food cost and seconds between hand-fed berries. Each leaves one medium pile.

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
