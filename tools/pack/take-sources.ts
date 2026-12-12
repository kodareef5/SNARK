import { relative, sep } from "node:path";
import { takeKey, type TakeSource } from "../../shared/debug.ts";
import type { ManifestSound } from "../../shared/pack/sound.ts";
import type { FoundSheet } from "./sound.ts";

/** Only the admin lookup sees the source behind a take. Its index follows the packed order. */
export function takeSources(root: string, sheets: readonly FoundSheet[], sounds: readonly ManifestSound[]): Record<string, TakeSource> {
  const owners = new Map(sheets.map((s) => [s.owner, s]));
  const index: Record<string, TakeSource> = {};
  for (const row of sounds) {
    const split = row.id.indexOf("/sound/");
    const source = owners.get(row.id.slice(0, split))!, name = row.id.slice(split + "/sound/".length);
    const dir = relative(root, source.dir).split(sep).join("/");
    const takes = source.sheet.sounds[name]!.takes;
    row.takes.forEach((t, i) => {
      const { file, start, end, voice } = takes[i]!;
      index[takeKey(row.id, i, t.hash)] = { sheet: dir + "/sounds.json", file: dir + "/" + file, start, end, voice };
    });
  }
  return index;
}
