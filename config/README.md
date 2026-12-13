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
| `boosted-50x` | The same at fifty |
| `dev` | What `bun run dev` reads: raising a creature takes minutes, damage numbers are shown, wild creatures are level 1 to 30, and the menu has the Creative entry |

A test reads every folder here and fails if anything in one is refused, unknown or without
effect (`tests/server/round5.test.ts`). Every setting is in the
[settings reference](../planning/reference/settings.md), which `bun run settings` writes.

## Sir. EE's numbers

`SirEE.ini` in a config folder holds Sir. EE's numbers: when he eats and drinks, how far he runs
from danger, where he builds, and a score for any of his jobs. A running server reads it again
within a second of a save and logs each line it refuses. `dev/SirEE.ini` lists every number at
its built-in value; a server without the file uses those.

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
