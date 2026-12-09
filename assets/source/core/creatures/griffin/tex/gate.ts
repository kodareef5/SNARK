// Whether a picture passes the build's picture gate as one texture step: bun tex/gate.ts ROLE FILE.png...
// Prints a line a file: "pass <bytes>" with the AVIF's size at the lowest quality that passed, or "miss". It asks the
// build's own cook (tools/pack/pictures.ts), so it is the build's Python, Pillow and block encoder that answer.
import { createHash } from "node:crypto";
import type { TextureRole } from "../../../../../../shared/pack/texture.ts";
import { readPicture } from "../../../../../../tools/pack/image.ts";
import { PictureCook, picturePython } from "../../../../../../tools/pack/pictures.ts";

const [role, ...files] = process.argv.slice(2) as [TextureRole, ...string[]];
const cook = new PictureCook(null, picturePython);
if (!cook.available) throw new Error("The build's Python has no Pillow that writes AVIF");
for (const file of files) {
  const picture = readPicture(file);
  const side = picture.width;
  const rgba = new Uint8Array(side * side * 4).fill(255);
  for (let i = 0; i < side * side; i++) for (let c = 0; c < Math.min(3, picture.channels); c++) rgba[i * 4 + c] = picture.data[i * picture.channels + c]!;
  const part = await cook.part(rgba, createHash("sha256").update(rgba).digest("hex"), side, role, false);
  console.log(`${file} ${part ? `pass ${part.length}` : "miss"}`);
}
