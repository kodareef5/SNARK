import { defaultPalette, nearestColour } from "../pack/palette.ts";

type EggColours = readonly [number, number, number, number, number, number];

const PALETTE = defaultPalette();
const tone = (rgb: number): number => nearestColour(PALETTE, rgb >> 16, (rgb >> 8) & 255, rgb & 255);
const CHALK = tone(0xf5f1ea);

function shell(background: number, marks: { blotches?: number; freckles?: number; streaks?: number; dashes?: number } = {}):
  readonly [EggColours, EggColours] {
  const ground = tone(background);
  const { blotches, freckles, streaks, dashes } = marks;
  const pigment = [ground, tone(blotches ?? background), tone(freckles ?? background),
    tone(streaks ?? background), tone(dashes ?? background)] as const;
  return [[...pigment, ground], [...pigment, CHALK]];
}

const SHELLS = new Map([
  ["core:dodo_egg", shell(0xbab2a5, { dashes: 0x807569 })],
  ["core:parasaur_egg", shell(0x61a9a5)],
  ["core:tek_parasaur_egg", shell(0x879997, { streaks: 0x46c5d4 })],
  ["core:carbonemys_egg", shell(0x394838, { freckles: 0x779a94, dashes: 0x637959 })],
  ["core:trike_egg", shell(0xb9a681, { blotches: 0x523b29 })],
  ["core:tek_trike_egg", shell(0x9a9a8a, { blotches: 0x426c6b, streaks: 0xe2ae63 })],
  ["core:raptor_egg", shell(0x7e9dc3, { freckles: 0x293444 })],
  ["core:stego_egg", shell(0x6c7646, { blotches: 0xb0a678, dashes: 0x302c22 })],
  ["core:tek_stego_egg", shell(0x7f8a8c, { blotches: 0x3e6070, streaks: 0x62c4d0 })],
  ["core:pteranodon_egg", shell(0xba9147, { streaks: 0x51402e })],
  ["core:brachio_egg", shell(0xbfb093, { freckles: 0x988a72, streaks: 0xccc3a2 })],
  ["core:spino_egg", shell(0x788f80, { streaks: 0xb6c4b2, dashes: 0x38423b })],
  ["core:rex_egg", shell(0x99654b, { blotches: 0x3d2224, freckles: 0x6f433a })],
  ["core:bronto_egg", shell(0xa19477, { streaks: 0x79563e, freckles: 0x4b4534 })],
  ["core:dimorph_egg", shell(0xb28258, { blotches: 0x594635, dashes: 0xc9aa79 })],
  ["core:gallimimus_egg", shell(0x91a88d, { freckles: 0x575f4b })],
  ["core:iguanodon_egg", shell(0x839052, { blotches: 0x394d38, streaks: 0xc5ae79 })],
  ["core:giga_egg", shell(0x55584f, { blotches: 0x822c1e, streaks: 0xc9976d })],
  ["core:kaprosuchus_egg", shell(0xa6a583, { freckles: 0x605c3d, dashes: 0x393c27 })],
  ["core:ichthyornis_egg", shell(0xb3c6bd, { freckles: 0x4c4f51 })],
  ["core:kentrosaurus_egg", shell(0x7f693b, { streaks: 0xd2a253, dashes: 0x362d29 })],
  ["core:kairuku_egg", shell(0xd5d6bc, { dashes: 0x71808b })],
  ["core:carno_egg", shell(0x965646, { blotches: 0x432822, dashes: 0xdeb980 })],
  ["core:deinonychus_egg", shell(0x44897f, { blotches: 0x273c38, freckles: 0xa6c19c })],
  ["core:dilophosaur_egg", shell(0x82775e, { freckles: 0x3a352c, streaks: 0x8d4737 })],
  ["core:dimetrodon_egg", shell(0x7d5039, { streaks: 0xd58c50, dashes: 0x433530 })],
  ["core:ankylo_egg", shell(0xa68d6a, { blotches: 0x67604f, freckles: 0x363429 })],
  ["core:baryonyx_egg", shell(0x6b8682, { blotches: 0x3c4a48, streaks: 0xbed0bc })],
  ["core:yutyrannus_egg", shell(0xbcb2a2, { streaks: 0x604a3c, dashes: 0x382f28 })],
  ["core:allosaur_egg", shell(0x6d765b, { blotches: 0x3f4e35, freckles: 0xd48647 })],
]);

export function eggColours(item: string, fertile: boolean): EggColours | undefined {
  return SHELLS.get(item)?.[fertile ? 1 : 0];
}
