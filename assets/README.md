# Assets

- [source](source/README.md): editable art, one folder per asset. A folder with an `asset.ts`
  is an asset, and `bun run art` builds it into a pack beside it.
- [raw](raw/README.md): packs made by other people, kept as they came, with their licence and
  where they came from. Third-party art must be CC0 or public domain.

Git holds the recipes: specs, Blender scripts, notes and credits. Pictures, models, sounds and
packs come from the `art` release, which `bun run media art` installs
([distribution](../distribution/README.md)). Without them the game runs on graybox meshes made
from the content definitions.

`bun run build` copies the packs into `client/dist/assets`.
