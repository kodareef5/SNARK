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

function book() {
  const m = new Casting(0);
  for (const sign of [1, -1]) {
    m.side = sign;
    m.plate([0, 0, 0], front, [[0, 58], [108, 82], [108, -68], [0, -92]], IRON, 24, 6);
    m.plate([0, 0, 12], front, [[2, 65], [43, 81], [97, 81], [97, -54], [43, -54], [2, -72]], ARMOR, 17, 4);
    m.plate([0, 0, 16], front, [[7, 62], [44, 76], [91, 76], [91, -46], [44, -46], [7, -60]], IRON, 6, 2, STEEL);
  }
  m.side = 1;
  m.rod([0, -80, 8], [0, 64, 8], 6, BRASS);
  for (const y of [-18, 4, 26, 48]) m.rod([24, y - 7, 18], [77, y, 18], 5, ICE);
  m.plate([0, 0, 23], front, [[33, -30], [61, -30], [61, -86], [47, -74], [33, -86]], GOLD, 12, 2, BRASS);
  m.side = -1;
  m.rod([50, -26, 18], [50, 46, 18], 4, ICE);
  for (const x of [26, 74]) {
    m.rod([50, -13, 18], [x, 7, 18], 4, ICE);
    m.turn([x, 9, 18], front, [[0, 11, EDGE], [7, 11, ICE]], 6);
  }
  m.turn([50, 43, 18], front, [[0, 18, ARMOR], [6, 18, ARMOR], [9, 12, GOLD]], 6);
  return m.finish();
}

function tribe() {
  const m = new Casting(0);
  for (const x of [-74, 74, 0]) {
    const leader = x === 0, z = leader ? 43 : 0, y = leader ? 4 : -26;
    m.turn([x, leader ? 51 : 19, z], front, [
      [-24, 24, BLACK], [0, 32, STEEL], [18, 28, leader ? EDGE : STEEL], [27, 14, ARMOR],
    ], 16, true);
    m.plate([x, y, z], front, [
      [-24, 0], [24, 0], [51, -21], [58, -70], [-58, -70], [-51, -21],
    ], leader ? ARMOR : STEEL, 34, 7);
    m.plate([x, y, z + 3], front, [[-29, -6], [29, -6], [0, -45]], BLACK, 8, 2);
    m.plate([x, y, z + 6], front, [[-22, -10], [22, -10], [0, -39]], leader ? GOLD : ICE, 5, 2);
  }
  return m.finish();
}

function visor() {
  const m = new Casting(0);
  for (const sign of [1, -1]) {
    m.side = sign;
    m.plate([0, 0, 21], front, [[0, 84], [53, 72], [81, 33], [71, -36], [35, -80], [0, -87]], IRON, 73, 6, STEEL);
    m.plate([0, 0, 32], front, [[0, 85], [52, 74], [80, 37], [26, 41], [0, 25]], ARMOR, 47, 6);
    m.plate([0, 0, 34], front, [[0, 53], [14, 69], [0, 77]], GOLD, 9, 2);
    m.plate([0, 0, 36], front, [[0, 26], [78, 39], [69, -15], [30, -39], [0, -20]], BLACK, 21, 4, STEEL);
    m.plate([0, 0, 39], front, [[0, 14], [67, 28], [60, -6], [30, -25], [0, -9]], ICE, 11, 3, STEEL);
    m.plate([0, 0, 35], front, [[71, -8], [78, -33], [44, -71], [23, -40]], STEEL, 35, 4);
    m.plate([0, 0, 41], front, [[0, -24], [30, -47], [27, -77], [0, -89]], ARMOR, 31, 5);
    m.plate([0, 0, 44], front, [[4, -44], [19, -54], [17, -70], [4, -76]], IRON, 7, 2, STEEL);
    m.turn([68, 1, 0], [1, 0, 0], [[0, 34, IRON], [19, 34, STEEL], [22, 28, EDGE], [23, 18, GOLD]], 8);
  }
  return m.finish();
}

/** Only the first portrait also has a model in the world. */
export function fieldPortraits(size: number): Uint8Array {
  const ee = eeMesh(), sources = eeSources();
  const portraits = [
    { mesh: ee, shot: { around: -16, above: 8, roll: -8, zoom: 1.08 } },
    { mesh: { ...ee, id: "ui:build", lods: [house()] }, shot: { around: 22, above: 13 } },
    { mesh: { ...ee, id: "ui:shop", lods: [cart()] }, shot: { around: 18, above: 10 } },
    { mesh: { ...ee, id: "ui:engrams", lods: [book()] }, shot: { around: -12, above: 12, roll: 5 } },
    { mesh: { ...ee, id: "ui:tribe", lods: [tribe()] }, shot: { around: 0, above: 10, roll: 0 } },
    { mesh: { ...ee, id: "ui:visor", lods: [visor()] }, shot: { around: 23, above: 7 } },
  ];
  const meshes = portraits.map(p => p.mesh);
  const pack = parsePack(buildPack(meshes, defaultPalette()));
  const painter = new IconPainter(pack, slot => {
    const id = pack.header.textures![slot]!.id;
    const source = sources.find(s => s.id === id)!;
    return { role: source.role, top: source.top, pictures: source.mips().map(m => rgbaPicture(source.role, m)) };
  }, size);
  const sheet = new Uint8Array(size * size * 4 * meshes.length);
  portraits.forEach(({ mesh, shot }, i) => {
    const index = pack.header.meshes.findIndex(m => m.id === mesh.id);
    const pixels = painter.draw(index, [], shot, [.85, .35, -.3]);
    for (let y = 0; y < size; y++) {
      sheet.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), (y * meshes.length + i) * size * 4);
    }
  });
  return iconPng(size * meshes.length, size, sheet);
}
