// bun assets/source/core/items/greatsword/review.ts [SCRATCH] [--level-distances d0,d1,...]
// Draws the built pack with the desktop textures a player decodes, from each review camera, into SCRATCH/review, and
// writes the cameras for review_scan.py. Level shots stand where the engine starts each level on High.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { findAssets } from "../../../../../tools/art/assets.ts";
import { materialsOf, mipsOf } from "../../../../../tools/art/materials.ts";
import { ModelView } from "../../../../../tools/snap.ts";
import { encodePng } from "../../../../../tools/snap/png.ts";
import { desktopPictures } from "../../creatures/scan_refit/review_textures.ts";

const args = process.argv.slice(2);
const scratch = resolve(args.find(a => !a.startsWith("--") && !/^[\d.,]+$/.test(a)) ?? "/private/tmp/snark-greatsword");
const at = args.indexOf("--level-distances");
const levelDistances = at < 0 ? [] : args[at + 1]!.split(",").map(Number);
const out = join(scratch, "review");
mkdirSync(out, { recursive: true });
const python = process.env.SNARK_ART_PYTHON ?? `${process.env.HOME}/.venvs/snark-art/bin/python`;
const width = 1280, height = 720, closeFov = .56, gameFov = 1.2217;
const background = [.76, .79, .80] as const;

const asset = (await findAssets()).find(a => a.id === "core:greatsword")!;
const pack = parsePack(readFileSync(asset.file));
const mesh = pack.meshIndex.get("core:greatsword")!;
const row = pack.header.meshes[mesh]!;
const material = materialsOf(asset)[0]!;
const own = (id: string) => id.startsWith(material.id + "/");
const sources = pack.header.textures!.filter(t => own(t.id)).map(t => ({ ...t, mips: () => mipsOf(material, t.role, t.top) }));
const maps = await desktopPictures(sources, python);
const view = new ModelView(pack, width, height, background);
for (const [slot, t] of pack.header.textures!.entries()) if (own(t.id)) view.texture(slot, t.role, maps.get(t.role)!);

const middle = (row.center[2]!) as number;
const shots = [
  { name: "side", level: 0, around: 90, above: 0, centre: [0, 0, middle], distance: 11.2, fovY: closeFov },
  { name: "quarter", level: 0, around: 55, above: 28, centre: [0, 0, middle], distance: 11.5, fovY: closeFov },
  { name: "skull", level: 0, around: 70, above: 12, centre: [0, 0.05, 1.65], distance: 4.2, fovY: closeFov },
  { name: "grip", level: 0, around: 105, above: 18, centre: [0, 0, -0.55], distance: 3.9, fovY: closeFov },
  { name: "edge", level: 0, around: 90, above: 80, centre: [0, 0, middle], distance: 11.2, fovY: closeFov },
  ...levelDistances.map((distance, level) => ({
    name: `level${level}`, level, around: 90, above: 8, centre: [0, 0, middle], distance, fovY: gameFov,
  })),
];
for (const shot of shots) {
  view.draw({ ...shot, centre: shot.centre as [number, number, number], radius: 6, perspective: { distance: shot.distance, fovY: shot.fovY },
    mesh, rig: null, colors: [15], textured: shot.level < (row.flat ?? row.lods.length), studio: {} });
  writeFileSync(join(out, `${shot.name}-pack.png`), encodePng(width, height, view.raster.color));
  console.log(`${shot.name}: level ${shot.level} from ${shot.distance} m`);
}
writeFileSync(join(out, "shots.json"), JSON.stringify({ width, height, background, shots }, null, 1));
