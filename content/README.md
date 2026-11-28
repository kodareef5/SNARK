# Gameplay content

Definitions of everything in the world, as TypeScript data: species, items, structures,
vehicles, foods, spawns, maps. `core.ts` gathers them into the core pack, `CORE_PACK`.

Each definition has an id of the form `namespace:name` and belongs to a class. The
[catalogue](../planning/reference/catalogue.md) lists the classes, what each must and may
declare, and every core definition. `bun run catalogue` writes it.

Packs stack. A later pack may extend a definition, define templates, or override fields of
an earlier pack's definition. It may define new ids only in its own namespace. Stacking is
resolved once, into a flat list (`shared/content/packs.ts`).

Code reads a definition's numbers from the compiled registry. Prefer that to comparing ids.

A definition's `mesh` is `box` (a graybox made from its collider) or the id of a mesh in an
asset pack. Colours are palette indices (`shared/pack/palette.ts`).

Content imports only from `shared`. No packages.
