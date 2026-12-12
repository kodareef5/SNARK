// Loaded before each test file under the check, and once by a plain `bun test` (bunfig.toml): what the last file left
// collected, the hang limit every test has, and under the check, what the worker is running and what the file cost.

import { afterAll, beforeEach, setDefaultTimeout } from "bun:test";
import { plugin } from "bun";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TEST_WATCH, hungAfter } from "./load.ts";
// The jet's code, which a browser fetches when it meets one, is every test's from the start, as it is the server's.
import "../../client/core/jet-late.ts";
// So are the planted feet, which a browser fetches after its first frame.
import "../../client/core/render/planted-late.ts";
// And the ragdolls, which come after its first frame or when a body lies in view.
import "../../client/core/ragdoll-late.ts";
// So are the screens that come when first opened.
import "../../client/core/ui/menu-pages.ts";
import "../../client/core/ui/rise-screens.ts";
import "../../client/core/ui/play-screens.ts";
import "../../client/core/ui/tame-wheel.ts";
// And what /help says, which comes as a command is first typed.
import "../../client/core/ui/chat-help.ts";
// And the vehicles', which come after its first frame or before it for a body seated.
import "../../client/core/vehicle-late.ts";
// And the effects, which come after its first frame or with the first shot.
import "../../client/core/effects-late.ts";
// And base meshing, the rooms and the plates, which come after its first frame.
import "../../client/core/render/bases-late.ts";

// A worker of `bun test --parallel` runs file after file in one process. JavaScriptCore collects by what has been made
// since its last collection, so what the last file left could stand through the next files: a worker held a gigabyte
// or more that the file it was running did not need.
Bun.gc(true);

const limit = hungAfter(Bun.main);
setDefaultTimeout(limit);

const dir = process.env[TEST_WATCH];
// A plain `bun test` of several files runs them in one process and loads this once: the files after the first would have
// Bun's own five seconds. So the limit is set again as each test file is read, which is handed on as it is. The check
// runs each file apart (--parallel), and this file before each.
if (!dir) {
  plugin({
    name: "hang-limit",
    setup(build) {
      build.onLoad({ filter: /\.test\.ts$/ }, (args) => {
        setDefaultTimeout(hungAfter(args.path));
        return { contents: readFileSync(args.path, "utf8"), loader: "ts" };
      });
    },
  });
}

if (dir) {
  // The file, its test now running (0 while it loads), when that began and its limit. A test that never yields to its
  // own timeout, such as a loop with no end, is stopped by the check from this.
  const now = join(dir, `${process.pid}.now`);
  let n = 0;
  const running = (): void => writeFileSync(now, `${Bun.main}\t${n++}\t${Date.now()}\t${limit}`);
  running();
  beforeEach(running);
  const from = process.cpuUsage();
  afterAll(() => {
    rmSync(now, { force: true });
    // This process's time only: processes a test starts are in the check's total, not here.
    const used = process.cpuUsage(from);
    appendFileSync(join(dir, `${process.pid}.tsv`), `${Bun.main}\t${(used.user + used.system) / 1e6}\n`);
  });
}
