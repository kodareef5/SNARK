import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { CITY_PLAYER_INPUTS, CITY_PLAYER_LAYOUT } from "../../shared/flight/suit-city-player.ts";
import { layoutHash } from "../../shared/learn/net.ts";

const python = join(homedir(), ".cache/snark-sound/.venv/bin/python");

test.skipIf(!existsSync(python))("PPO starts from a selected city actor and resumes its own practice", () => {
  const dir = mkdtempSync(join(tmpdir(), "city-ppo-"));
  try {
    const source = join(dir, "source.json.gz"), run = join(dir, "training");
    const sizes = [CITY_PLAYER_INPUTS, 256, 256, 128, 8];
    const biases = sizes.slice(1).map(size => Array<number>(size).fill(0));
    biases.at(-1)![2] = .7;
    const actor = JSON.stringify({ layout: CITY_PLAYER_LAYOUT.name, hash: layoutHash(CITY_PLAYER_LAYOUT), sizes,
      mean: Array<number>(sizes[0]!).fill(0), scale: Array<number>(sizes[0]!).fill(1),
      weights: sizes.slice(1).map((size, i) => Array<number>(size * sizes[i]!).fill(0)), biases });
    const sha = createHash("sha256").update(actor).digest("hex");
    writeFileSync(source, gzipSync(actor));
    const train = (...args: string[]) => {
      const result = Bun.spawnSync([python, "-I", "tools/learn/py/city_player.py", "--run", run, "--workers", "1",
        "--envs", "2", "--steps", "4", "--eval-seeds", "1", "--eval-every", "1", ...args],
        { env: { ...process.env, CUDA_VISIBLE_DEVICES: "" } });
      if (result.exitCode) throw Error(result.stderr.toString());
    };
    train("--decisions", "8", "--start-actor", source);
    const initial = JSON.parse(readFileSync(join(run, "initial.json"), "utf8"));
    expect(initial.about.baseline).toBe(sha);
    expect(initial.biases.at(-1)[2]).toBeCloseTo(.7);
    train("--resume", "--decisions", "16");
    const final = JSON.parse(readFileSync(join(run, "latest.json"), "utf8"));
    expect(final.about.source).toBe(sha);
    expect(final.about.decisions).toBe(16);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
