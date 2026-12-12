import { WYVERNS } from "../../content/creatures/wyvern.ts";
import { ELEMENTS } from "../../shared/sim/wyvern.ts";
import { test } from "../fixtures/needs-art.ts";
import { checkCast, checkRig } from "../fixtures/wyvern.ts";

test("each Wyvern rig carries the moves and sockets for its rank", () => {
  for (const kind of WYVERNS) checkRig(kind);
});

for (const element of ELEMENTS) {
  test(element + " breath starts at the jaw and respects cooldown", () => checkCast(element));
}
