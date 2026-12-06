// Report each AVIF ladder candidate after the player's BC encoder.
import { resolve } from "node:path";
import { fastBlocks } from "../../../../../shared/pack/fastblocks.ts";
import { mipsOf, type Material } from "../../../../../tools/art/materials.ts";
import { decodeBc5, decodeBc7 } from "../../../../../tools/pack/bc.ts";

function angles(want: Uint8Array, got: Uint8Array): { mean: number; over: number } {
  let sum = 0, above = 0;
  for (let i = 0; i < want.length; i += 4) {
    const x = want[i]! / 127.5 - 1, y = want[i + 1]! / 127.5 - 1;
    const u = got[i]! / 127.5 - 1, v = got[i + 1]! / 127.5 - 1;
    const z = Math.sqrt(Math.max(0, 1 - x*x - y*y)), w = Math.sqrt(Math.max(0, 1 - u*u - v*v));
    const dot = (x*u + y*v + z*w) / (Math.hypot(x, y, z) * Math.hypot(u, v, w));
    const angle = Math.acos(Math.min(1, Math.max(-1, dot))) * 180 / Math.PI;
    sum += angle;
    if (angle > 5) above++;
  }
  const count = want.length / 4;
  return { mean: sum / count, over: 100 * above / count };
}

function psnr(want: Uint8Array, got: Uint8Array): number {
  let squared = 0;
  for (let i = 0; i < want.length; i++) if ((i & 3) !== 3) squared += (got[i]! - want[i]!) ** 2;
  return 10 * Math.log10(255 ** 2 * (want.length * .75) / squared);
}

export async function ladder(material: Material, python: string): Promise<void> {
  const codec = resolve(import.meta.dir, "../../../../../tools/pack/pictures.py");
  for (const role of ["base", "normal"] as const) {
    const normal = role === "normal";
    const mips = mipsOf(material, role, 2048);
    for (const side of [2048, 1024]) {
      const want = mips[Math.log2(side)]!;
      for (const quality of [60, 75, 85, 95]) {
        const run = Bun.spawn([python, codec, "write", role, String(side), String(quality), "opaque"],
          { stdin: want, stdout: "pipe", stderr: "pipe" });
        const [bytes, error, code] = await Promise.all([new Response(run.stdout).arrayBuffer(), new Response(run.stderr).text(), run.exited]);
        if (code) throw new Error(error.trim());
        const length = new DataView(bytes).getUint32(0, true);
        const rgba = new Uint8Array(bytes, 8 + length);
        const blocks = fastBlocks(rgba, side, side, normal ? "bc5" : "bc7");
        const prefix = `${role} ${side} q${quality} ${length + 4} bytes`;
        if (normal) {
          const { mean, over } = angles(want, decodeBc5(blocks, side, side));
          console.log(`${prefix} mean=${mean.toFixed(4)}deg over5=${over.toFixed(4)}% ${mean <= 1.5 && over <= 1 ? "pass" : "miss"}`);
        } else {
          const score = psnr(want, decodeBc7(blocks, side, side));
          console.log(`${prefix} PSNR=${score.toFixed(3)}dB ${score >= 40 ? "pass" : "miss"}`);
        }
      }
    }
  }
}
