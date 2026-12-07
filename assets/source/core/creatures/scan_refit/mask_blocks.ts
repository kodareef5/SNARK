// Keep encoded glass and glow inside their painted supports on desktop and mobile.
import { readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeAstcBlock16, encodeAstc } from "../../../../../tools/pack/astc.ts";
import { decodeBc7, encodeBc7 } from "../../../../../tools/pack/bc.ts";
import { encodePng, readPicture } from "../../../../../tools/pack/image.ts";

const astc = new Uint16Array(64);

export function spillCount(painted: Uint8Array, side: number, bcBlocks: Uint8Array, astcBlocks: Uint8Array): { bc: number; mobile: number } {
  const decoded = decodeBc7(bcBlocks, side, side);
  let bc = 0, mobile = 0;
  const across = Math.ceil(side / 4);
  for (let block = 0; block < across ** 2; block++) {
    if (!decodeAstcBlock16(astcBlocks, block * 16, 4, false, astc)) throw new Error("Invalid ASTC mask block");
    const x = 4 * (block % across), y = 4 * Math.floor(block / across);
    for (let dy = 0; dy < 4 && y + dy < side; dy++) for (let dx = 0; dx < 4 && x + dx < side; dx++) {
      const at = 4 * ((y + dy) * side + x + dx), src = 4 * (4 * dy + dx);
      for (let c = 0; c < 2; c++) if (!painted[at + c]) {
        if (decoded[at + c]) bc++;
        if (astc[src + c]) mobile++;
      }
    }
  }
  return { bc, mobile };
}

function spills(rgba: Uint8Array): boolean {
  const { bc, mobile } = spillCount(rgba, 4, encodeBc7(rgba, 4, 4, 3), encodeAstc(rgba, 4, 4, "linear", 4));
  return bc + mobile > 0;
}

function condition(painted: Uint8Array): Uint8Array {
  if (!spills(painted)) return painted;
  const candidate = painted.slice(), best = painted.slice();
  let least = Infinity;
  // Refit only a spilling block. Rounding down preserves its space among all six dye weights.
  for (const step of [2, 4, 8, 16, 32, 64, 128, 255, 256]) {
    for (const blue of [1, step, 256]) {
      let cost = 0;
      for (let i = 0; i < 64; i++) {
        const c = i & 3;
        if (c === 3) continue;
        const quantum = c === 2 ? blue : step;
        const value = painted[i]!;
        candidate[i] = value - value % quantum;
        cost += (value - candidate[i]!) ** 2;
      }
      if (cost < least && !spills(candidate)) {
        best.set(candidate);
        least = cost;
      }
    }
    if (least <= step ** 2) break;
  }
  if (!Number.isFinite(least)) throw new Error("The encoded block extends beyond its painted rim");
  return best;
}

function conditionMip(file: string): void {
  const picture = readPicture(file), side = picture.width;
  if (picture.channels !== 3 || picture.depth !== 8 || picture.height !== side) throw new Error("Expected a square 8-bit RGB mask");
  const block = new Uint8Array(64).fill(255);
  let touched = 0, lost = 0, weight = 0;
  for (let y = 0; y < side; y += 4) for (let x = 0; x < side; x += 4) {
    for (let j = 0; j < 16; j++) {
      const at = 3 * (Math.min(side - 1, y + (j >> 2)) * side + Math.min(side - 1, x + (j & 3)));
      for (let c = 0; c < 3; c++) block[4 * j + c] = picture.data[at + c]!;
    }
    const safe = condition(block);
    if (safe !== block) touched++;
    for (let dy = 0; dy < 4 && y + dy < side; dy++) for (let dx = 0; dx < 4 && x + dx < side; dx++) {
      const at = 3 * ((y + dy) * side + x + dx), src = 4 * (4 * dy + dx);
      for (let c = 0; c < 3; c++) {
        if (c < 2) {
          lost += block[src + c]! - safe[src + c]!;
          weight += block[src + c]!;
        }
        picture.data[at + c] = safe[src + c]!;
      }
    }
  }
  if (touched) {
    writeFileSync(file + ".tmp", encodePng(picture));
    renameSync(file + ".tmp", file);
  }
  console.log(`Mask ${side}: ${touched} blocks conditioned, ${(100 * lost / Math.max(1, weight)).toFixed(3)}% glass and line weight removed; BC7 and ASTC stay inside the painted support.`);
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error("Give the directory of authored mask2 mips");
  const files = readdirSync(dir).filter(file => /^\d+\.png$/.test(file));
  if (!files.length) throw new Error("No mask mips to condition");
  for (const name of files) conditionMip(join(dir, name));
}
