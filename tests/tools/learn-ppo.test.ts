import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

const PY = `${homedir()}/.cache/snark-sound/.venv/bin/python`;

test.skipIf(!existsSync(PY))("the learner's loss, gradient and advantages match a hand calculation", () => {
  const r = Bun.spawnSync([PY, "-I", "tools/learn/py/check_ppo.py"], { cwd: new URL("../../", import.meta.url).pathname });
  const out = r.stdout.toString();
  expect(out).not.toContain("FAIL");
  expect(out.match(/^ok /gm)?.length).toBe(9);
  expect(r.exitCode).toBe(0);
});
