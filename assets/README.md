# Assets

- [source](source/README.md): editable art, one folder per asset. A folder with an `asset.ts`
  is an asset, and `bun run art` builds it into a pack beside it.
- [raw](raw/README.md): packs made by other people, kept as they came, with their licence and
  where they came from. Third-party art uses CC0 or public domain by default. The great white
  shark carries its [CC BY 4.0 credit](source/core/creatures/great_white_shark/CREDIT.txt).

Git holds the recipes: specs, Blender scripts, notes and credits. Pictures, models, sounds and
packs come from the `art` release, which `bun run media art` installs
([distribution](../distribution/README.md)). A few small assets keep their files in Git
instead; `distribution/bundled-art.json` lists them. Without the art the game runs on graybox
meshes made from the content definitions.

`bun run build` copies the packs into `client/dist/assets`.
