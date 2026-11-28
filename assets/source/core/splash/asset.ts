// The splash flipbooks: three pictures a book, NAME.base.png, NAME.mask.png and NAME.motion.png, made by bake.py and
// assemble.py beside this file (BRIEF.md).
// The books, their bands and their numbers are client/core/render/splash-flipbook.ts BOOKS.

import { BOOKS } from "../../../../client/core/render/splash-flipbook.ts";
import type { FlipbookAsset } from "../../../../tools/art/spec.ts";

export default {
  kind: "flipbook",
  books: BOOKS.map((b) => ({ name: b.name, base: `${b.name}.base.png`, mask: `${b.name}.mask.png`, motion: `${b.name}.motion.png` })),
} satisfies FlipbookAsset;
