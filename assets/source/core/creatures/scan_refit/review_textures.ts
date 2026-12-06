// ModelView uploads RGBA. Decode the desktop blocks and AVIF ranges the player receives.
import type { TextureRole } from "../../../../../shared/pack/texture.ts";
import { decodeBc5, decodeBc7 } from "../../../../../tools/pack/bc.ts";
import { eachTexture, type TextureSource } from "../../../../../tools/pack/encode.ts";
import { pictureBlocks } from "../../../../../tools/pack/pictures.ts";
import { rgbaPicture } from "../../../../../tools/pack/texture.ts";

export async function desktopPictures(sources: TextureSource[], python: string): Promise<Map<TextureRole, Uint8Array[]>> {
  const maps = new Map<TextureRole, Uint8Array[]>();
  await eachTexture(sources, { workers: 3, pictures: true, python }, async ({ bc }) => {
    maps.set(bc.role, bc.pictures.map((part, k) => {
      const side = 1 << k;
      const avif = k >= 8 && ((bc.pictureSteps ?? 0) & (1 << (k - 6))) !== 0;
      const blocks = avif ? pictureBlocks(part, side, bc.role, python) : part;
      const rgba = (bc.role === "normal" ? decodeBc5 : decodeBc7)(blocks, side, side);
      return rgbaPicture(bc.role, rgba);
    }));
  });
  return maps;
}
