import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { eeSources } from "../pack/ee-finish.ts";
import { eeMesh } from "../pack/ee-model.ts";
import { IconPainter, iconPng } from "../pack/icons.ts";
import { rgbaPicture } from "../pack/texture.ts";
import { buildPack } from "../pack/write.ts";

/** Draw the field portrait from the same castings and maps as the flying drone. */
export function eePortrait(size: number): Uint8Array {
  const pack = parsePack(buildPack([eeMesh()], defaultPalette())), sources = eeSources();
  const painter = new IconPainter(pack, slot => {
    const id = pack.header.textures![slot]!.id;
    const source = sources.find(s => s.id === id)!;
    return { role: source.role, top: source.top, pictures: source.mips().map(m => rgbaPicture(source.role, m)) };
  }, size);
  const pixels = painter.draw(0, [], { around: -16, above: 8, roll: -8, zoom: 1.08 }, [.85, .35, -.3]);
  return iconPng(size, size, pixels);
}
