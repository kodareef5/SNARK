![A rider flies over Biscayne Bay at twilight beneath the blue Tide Eye, with the live desktop HUD visible](docs/media/hero.webp)

# SNARK · Miami Devolved

ARK-style dinosaur survival and GTA-style vehicles in a persistent multiplayer browser game. [Changelog](CHANGELOG.txt)

- **Any city** · A procedural map pipeline turns public data into a playable city, with room for agents to add to it. Launching with Miami and four more real cities: Tampa, Las Vegas, Los Angeles, San Francisco. Each map spans roughly 16 km by 16 km.
- **Survival** · Form tribes, unlock engrams, craft gear, snap bases together. Knock out, tame, breed and ride dinosaurs.
- **Vehicles** · Cars, trucks and a bus, boats from jet skis to yachts, and helicopters. Passengers, cargo, fuel and persistent parking.
- **Multiplayer** · Client-predicted movement, lag-compensated hits, crash-safe survivor and gear transfers between servers.
- **Engine** · Native WebGL 2, TypeScript on Bun, zero runtime dependencies. An iPhone benchmark hit a 17 ms median frame at minute ten with 800 bodies.
- **Modding** · Content packs define creatures and engrams. ARK-style INIs tune servers. MCP agents harvest, craft and ride as players.

**Play** [getsnark.com](https://getsnark.com) → the worlds online, and the [wiki](https://getsnark.com/wiki/)

**Run locally** `bun install --frozen-lockfile && bun run dev` → `localhost:8787`

**Host a world** `TUNNEL=quick deploy/host.sh miami` → a world your friends can open ([hosting a world](deploy/README.md))

[Map pipeline](tools/maps/README.md) · [Art & downloads](distribution/README.md) · [Agent setup](agent/README.md#run-it) · [Benchmarks](planning/quality/performance.md) · [Code license](LICENSE)

[![Six mobile gameplay screens frame the SNARK emblem and a Meridian-armored rider on a roaring Rex at sunset](docs/media/mobile.webp)](docs/media/mobile.webp)

[![The wiki’s Rex dossier, item index and home page with three mounted flyers at daybreak](docs/media/wiki.webp)](docs/media/wiki.webp)

[![The cluster admin’s map replay, supply drops and Vegas ball screens](docs/media/admin-views.webp)](docs/media/admin-views.webp)

https://github.com/user-attachments/assets/2ffa3176-d771-49ce-8856-56353764e1c3

[![A Wraith banks over the Vegas ball as its screen changes from lava to ocean at sunset](docs/media/vegas-jet.webp)](docs/media/vegas-jet.webp)

[![At the Lookout, a plasma bolt leaves a survivor’s rifle as a damage number hangs over a red-lit raptor](docs/media/lookout.webp)](docs/media/lookout.webp)

[![Five building tiers line the Miami shore, from a thatch hut to a glowing Tek base behind the stone lookout and metal tower](docs/media/beach-buildings.webp)](docs/media/beach-buildings.webp)

[![A mounted Pteranodon crosses Biscayne Bay at sunset beside a map of SNARK’s 266.3 km² Miami, with four smaller areas drawn at the same scale](docs/media/map-size.webp)](docs/media/map-size.webp)

[![A Meridian rider crosses Flagler Street on a saddled Rex between downtown Miami towers, with the landscape phone controls visible](docs/media/rex-on-flagler.webp)](docs/media/rex-on-flagler.webp)

[![A Meridian rider on a black Tek Trike with a gold frill faces three metal towers firing a wall of plasma](docs/media/tek-trike.webp)](docs/media/tek-trike.webp)

[![Tek Stegos and their young gather beside a Tek Parasaur under Miami’s blue obelisk at night](docs/media/tek-family.webp)](docs/media/tek-family.webp)

[![Sir. EE’s menu is open beside a mounted Griffin standing with wings spread. A Lightning Wyvern and its rider miss a diving Griffin overhead](docs/media/sir-ee.webp)](docs/media/sir-ee.webp)

[![A mounted Rex swings a greatsword through a tree trunk beside a rider on a Grayzer](docs/media/grayzer.webp)](docs/media/grayzer.webp)

[![Two Meridian-armored survivors sprint across Virginia Key as a Rex gives chase beneath the blue Tide Eye at sunset](docs/media/tide-chase.webp)](docs/media/tide-chase.webp)
