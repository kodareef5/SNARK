import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { eeSources } from "../pack/ee-finish.ts";
import { ARMOR, BLACK, BRASS, Casting, EDGE, GOLD, ICE, IRON, STEEL, eeMesh } from "../pack/ee-model.ts";
import { IconPainter, iconPng } from "../pack/icons.ts";
import { rgbaPicture } from "../pack/texture.ts";
import { buildPack } from "../pack/write.ts";

const front: [number, number, number] = [0, 0, 1];

function house() {
  const m = new Casting(0);
  m.plate([0, 0, 72], front, [[0, 92], [-90, 23], [-90, -91], [90, -91], [90, 23]], STEEL, 144, 6);
  m.plate([0, 0, 82], front, [[-103, -103], [103, -103], [103, -81], [-103, -81]], IRON, 164, 5);
  for (const sign of [1, -1]) {
    m.side = sign;
    m.plate([0, 0, 89], front, [[0, 80], [107, 1], [120, 23], [0, 115]], ARMOR, 178, 4, EDGE, STEEL);
    m.rod([0, 93, 90], [106, 15, 90], 5, ICE);
    m.plate([0, 0, 77], front, [[0, 2], [34, 2], [34, -84], [0, -84]], BLACK, 9);
    m.plate([0, 0, 79], front, [[4, -8], [26, -8], [26, -80], [4, -80]], GOLD, 4);
    for (const y of [-43, -9]) m.plate([0, 0, 75], front, [[46, y], [75, y], [75, y + 25], [46, y + 25]], ICE, 6);
  }
  return m.finish();
}

function cart() {
  const m = new Casting(0);
  for (const x of [-43, 55]) {
    m.turn([x, -60, 0], front, [[-38, 19, BLACK], [38, 19, IRON], [42, 16, EDGE], [42, 11, BLACK], [43, 8, ICE]], 16, true);
  }
  m.plate([0, 0, 32], front, [[-65, 50], [98, 50], [73, -21], [-45, -21]], STEEL, 64, 5);
  for (const x of [-12, 40]) {
    m.turn([x, 47, 0], front, [[-9, 32, BRASS], [9, 32, BRASS], [12, 29, GOLD], [12, 23, BRASS], [10, 20, GOLD]], 24, true);
  }
  for (const z of [-34, 34]) {
    m.rod([-79, 89, z], [-43, -35, z], 9, ARMOR);
    m.rod([-109, 89, z], [-79, 89, z], 10, ICE);
    m.rod([-43, -35, z], [66, -35, z], 8, ARMOR);
    for (const x of [-35, -3, 29, 61]) m.rod([x, 40, z], [x + (13 - x) * .26, -13, z], 6, ICE);
    m.rod([-65, 50, z], [98, 50, z], 9, EDGE);
    m.rod([-44, -17, z], [70, -17, z], 7, ARMOR);
  }
  m.rod([-109, 89, -34], [-109, 89, 34], 10, ICE);
  return m.finish();
}

/** Only the UI pack includes the house and cart. */
export function fieldPortraits(size: number): Uint8Array {
  const ee = eeMesh(), sources = eeSources();
  const meshes = [ee, { ...ee, id: "ui:build", lods: [house()] }, { ...ee, id: "ui:shop", lods: [cart()] }];
  const pack = parsePack(buildPack(meshes, defaultPalette()));
  const painter = new IconPainter(pack, slot => {
    const id = pack.header.textures![slot]!.id;
    const source = sources.find(s => s.id === id)!;
    return { role: source.role, top: source.top, pictures: source.mips().map(m => rgbaPicture(source.role, m)) };
  }, size);
  const sheet = new Uint8Array(size * size * 4 * meshes.length);
  const shots = [{ around: -16, above: 8, roll: -8, zoom: 1.08 }, { around: 22, above: 13 }, { around: 18, above: 10 }];
  meshes.forEach((mesh, i) => {
    const index = pack.header.meshes.findIndex(m => m.id === mesh.id);
    const pixels = painter.draw(index, [], shots[i], [.85, .35, -.3]);
    for (let y = 0; y < size; y++) {
      sheet.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), (y * meshes.length + i) * size * 4);
    }
  });
  return iconPng(size * meshes.length, size, sheet);
}
